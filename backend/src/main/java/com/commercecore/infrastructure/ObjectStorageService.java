package com.commercecore.infrastructure;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3ClientBuilder;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Tenant-isolated object storage backed by AWS SDK for Java v2 ({@link S3Client}) when
 * {@code S3_BUCKET} is configured, with durable local tenant namespace persistence fallback.
 */
@Service
public class ObjectStorageService {

    private static final Logger log = LoggerFactory.getLogger(ObjectStorageService.class);

    private final Path baseDir;
    private final String s3Bucket;
    private final S3Client s3Client;
    private final boolean ownsS3Client;

    @Autowired
    public ObjectStorageService(@Value("${app.storage-dir:./data/object-storage}") String storageDir,
                                @Value("${S3_BUCKET:}") String s3Bucket,
                                @Value("${AWS_REGION:us-east-1}") String awsRegion,
                                @Value("${S3_ENDPOINT:}") String s3Endpoint) {
        this.baseDir = Paths.get(storageDir).toAbsolutePath().normalize();
        this.s3Bucket = s3Bucket == null ? "" : s3Bucket.trim();
        this.s3Client = this.s3Bucket.isEmpty() ? null : buildS3Client(awsRegion, s3Endpoint);
        this.ownsS3Client = this.s3Client != null;
        initBaseDir();
    }

    public ObjectStorageService(String storageDir, String s3Bucket, S3Client s3Client) {
        this.baseDir = Paths.get(storageDir).toAbsolutePath().normalize();
        this.s3Bucket = s3Bucket == null ? "" : s3Bucket.trim();
        this.s3Client = s3Client;
        this.ownsS3Client = false;
        initBaseDir();
    }

    private void initBaseDir() {
        try {
            Files.createDirectories(this.baseDir);
        } catch (Exception e) {
            log.warn("Could not initialize object storage directory {}: {}", this.baseDir, e.getMessage());
        }
    }

    private S3Client buildS3Client(String awsRegion, String s3Endpoint) {
        String regionValue = (awsRegion == null || awsRegion.isBlank()) ? "us-east-1" : awsRegion.trim();
        S3ClientBuilder builder = S3Client.builder()
                .region(Region.of(regionValue))
                .credentialsProvider(DefaultCredentialsProvider.create());
        if (s3Endpoint != null && !s3Endpoint.isBlank()) {
            builder.endpointOverride(URI.create(s3Endpoint.trim()))
                    .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
        }
        return builder.build();
    }

    public String putTextObject(String tenantId, String key, String content) {
        String safeTenant = (tenantId == null || tenantId.isBlank()) ? "platform" : tenantId.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (key == null || key.contains("..")) {
            log.warn("Object storage rejected traversal key: {}", key);
            return "";
        }
        String safeKey = key.replace('\\', '/');
        if (safeKey.startsWith("/")) {
            safeKey = safeKey.substring(1);
        }
        String objectKey = safeTenant + "/" + safeKey;
        try {
            Path target = baseDir.resolve(safeTenant).resolve(safeKey).normalize();
            if (!target.startsWith(baseDir)) {
                throw new IllegalArgumentException("Invalid object key path");
            }
            if (!s3Bucket.isEmpty() && s3Client != null) {
                s3Client.putObject(
                        PutObjectRequest.builder()
                                .bucket(s3Bucket)
                                .key(objectKey)
                                .contentType("text/plain; charset=utf-8")
                                .build(),
                        RequestBody.fromString(content, StandardCharsets.UTF_8)
                );
                return "s3://" + s3Bucket + "/" + objectKey;
            }
            Files.createDirectories(target.getParent());
            Files.writeString(target, content, StandardCharsets.UTF_8);
            return "file://" + objectKey;
        } catch (Exception e) {
            log.warn("Object storage write skipped for {}: {}", key, e.getMessage());
            return "";
        }
    }

    public String getBackendMode() {
        return s3Bucket.isEmpty() ? "local-tenant-bucket" : "aws-sdk-s3:" + s3Bucket;
    }

    @PreDestroy
    public void close() {
        if (ownsS3Client && s3Client != null) {
            s3Client.close();
        }
    }
}
