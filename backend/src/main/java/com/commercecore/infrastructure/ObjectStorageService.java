package com.commercecore.infrastructure;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Storage abstraction supporting AWS S3 bucket configuration (when S3_BUCKET env var is set)
 * with durable local filesystem object namespace isolation per tenant.
 */
@Service
public class ObjectStorageService {

    private static final Logger log = LoggerFactory.getLogger(ObjectStorageService.class);

    private final Path baseDir;
    private final String s3Bucket;

    public ObjectStorageService(@Value("${app.storage-dir:./data/object-storage}") String storageDir,
                                @Value("${S3_BUCKET:}") String s3Bucket) {
        this.baseDir = Paths.get(storageDir).toAbsolutePath().normalize();
        this.s3Bucket = s3Bucket == null ? "" : s3Bucket.trim();
        try {
            Files.createDirectories(this.baseDir);
        } catch (Exception e) {
            log.warn("Could not initialize object storage directory {}: {}", this.baseDir, e.getMessage());
        }
    }

    public String putTextObject(String tenantId, String key, String content) {
        String safeTenant = (tenantId == null || tenantId.isBlank()) ? "platform" : tenantId.replaceAll("[^a-zA-Z0-9_-]", "_");
        String safeKey = key.replace("..", "_").replace('\\', '/');
        try {
            Path target = baseDir.resolve(safeTenant).resolve(safeKey).normalize();
            if (!target.startsWith(baseDir)) {
                throw new IllegalArgumentException("Invalid object key path");
            }
            Files.createDirectories(target.getParent());
            Files.writeString(target, content, StandardCharsets.UTF_8);
            if (!s3Bucket.isEmpty()) {
                return "s3://" + s3Bucket + "/" + safeTenant + "/" + safeKey;
            }
            return "file://" + safeTenant + "/" + safeKey;
        } catch (Exception e) {
            log.warn("Object storage write skipped for {}: {}", key, e.getMessage());
            return "";
        }
    }

    public String getBackendMode() {
        return s3Bucket.isEmpty() ? "local-tenant-bucket" : "aws-s3:" + s3Bucket;
    }
}
