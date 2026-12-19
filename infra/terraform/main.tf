terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "environment" {
  type    = string
  default = "production"
}

resource "aws_kms_key" "platform_kms" {
  description             = "KMS key for CommerceCore RDS, S3, and PII encryption"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_s3_bucket" "vendor_assets" {
  bucket = "commercecore-vendor-assets-${var.environment}"
}

resource "aws_s3_bucket_versioning" "vendor_assets_versioning" {
  bucket = aws_s3_bucket.vendor_assets.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "vendor_assets_retention" {
  bucket = aws_s3_bucket.vendor_assets.id
  rule {
    id     = "expire-noncurrent-90d"
    status = "Enabled"
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "vendor_assets_sse" {
  bucket = aws_s3_bucket.vendor_assets.id
  rule {
    apply_server_side_encryption_by_default {
      kms_master_key_id = aws_kms_key.platform_kms.arn
      sse_algorithm     = "aws:kms"
    }
  }
}

resource "aws_vpc" "platform" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags = { Name = "commercecore-${var.environment}-vpc" }
}

resource "aws_subnet" "private_a" {
  vpc_id            = aws_vpc.platform.id
  cidr_block        = "10.20.1.0/24"
  availability_zone = "${var.aws_region}a"
  tags = { Name = "commercecore-${var.environment}-private-a" }
}

resource "aws_subnet" "private_b" {
  vpc_id            = aws_vpc.platform.id
  cidr_block        = "10.20.2.0/24"
  availability_zone = "${var.aws_region}b"
  tags = { Name = "commercecore-${var.environment}-private-b" }
}

resource "aws_db_subnet_group" "postgres" {
  name       = "commercecore-${var.environment}-db-subnets"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}

resource "aws_db_instance" "postgres" {
  identifier              = "commercecore-${var.environment}-pg15"
  engine                  = "postgres"
  engine_version          = "15.4"
  instance_class          = "db.m6i.large"
  allocated_storage       = 100
  multi_az                = true
  db_subnet_group_name    = aws_db_subnet_group.postgres.name
  storage_encrypted       = true
  kms_key_id              = aws_kms_key.platform_kms.arn
  backup_retention_period = 35
  skip_final_snapshot     = false
}

provider "aws" {
  alias  = "west"
  region = "us-west-2"
}

resource "aws_db_instance" "postgres_west_replica" {
  provider            = aws.west
  identifier          = "commercecore-${var.environment}-pg15-uswest2"
  replicate_source_db = aws_db_instance.postgres.arn
  instance_class      = "db.m6i.large"
  storage_encrypted   = true
  skip_final_snapshot = true
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id = "commercecore-${var.environment}-redis"
  description          = "Redis 7 cluster for caching and rate limiting"
  engine               = "redis"
  engine_version       = "7.0"
  node_type            = "cache.r6g.large"
  num_node_groups            = 3
  replicas_per_node_group    = 1
  snapshot_retention_limit   = 7
  snapshot_window            = "01:00-02:00"
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
}

provider "aws" {
  alias  = "dr"
  region = "eu-west-1"
}

resource "aws_db_instance" "postgres_dr_replica" {
  provider               = aws.dr
  identifier             = "commercecore-${var.environment}-pg15-dr"
  replicate_source_db    = aws_db_instance.postgres.arn
  instance_class         = "db.m6i.large"
  storage_encrypted      = true
  skip_final_snapshot    = true
}

resource "aws_sqs_queue" "domain_events" {
  name                      = "commercecore-${var.environment}-domain-events.fifo"
  fifo_queue                = true
  kms_master_key_id         = aws_kms_key.platform_kms.arn
  message_retention_seconds = 1209600
}

resource "aws_iam_role" "eks_cluster" {
  name = "commercecore-${var.environment}-eks-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Principal = { Service = "eks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role" "eks_nodes" {
  name = "commercecore-${var.environment}-eks-node-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}

resource "aws_eks_cluster" "platform" {
  name     = "commercecore-${var.environment}-eks"
  role_arn = aws_iam_role.eks_cluster.arn
  vpc_config {
    subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_b.id]
  }
}

resource "aws_eks_node_group" "platform_nodes" {
  cluster_name    = aws_eks_cluster.platform.name
  node_group_name = "commercecore-${var.environment}-ng"
  node_role_arn   = aws_iam_role.eks_nodes.arn
  subnet_ids      = [aws_subnet.private_a.id, aws_subnet.private_b.id]
  instance_types  = ["m6i.large"]

  scaling_config {
    desired_size = 3
    max_size     = 10
    min_size     = 3
  }
}
