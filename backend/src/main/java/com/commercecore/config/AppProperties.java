package com.commercecore.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "app")
public class AppProperties {

    private String jwtSecret = "commerce-core-dev-jwt-secret-key-2026-minimum-32-chars";
    private String jwtPreviousSecret = "commerce-core-prev-jwt-secret-key-2025-minimum-32-chars";
    private String aesKey = "commerce-core-aes-256-encryption-key-2026";
    private long accessTtlSeconds = 900;
    private long refreshTtlDays = 7;
    private long sessionIdleTimeoutMinutes = 30;
    private String corsOrigins = "http://localhost:5173,http://127.0.0.1:5173";
    private boolean seedDemoData = true;
    private int rateLimitAuth = 1000;
    private int rateLimitAnon = 100;

    public String getJwtSecret() { return jwtSecret; }
    public void setJwtSecret(String jwtSecret) { this.jwtSecret = jwtSecret; }

    public String getJwtPreviousSecret() { return jwtPreviousSecret; }
    public void setJwtPreviousSecret(String jwtPreviousSecret) { this.jwtPreviousSecret = jwtPreviousSecret; }

    public String getAesKey() { return aesKey; }
    public void setAesKey(String aesKey) { this.aesKey = aesKey; }

    public long getAccessTtlSeconds() { return accessTtlSeconds; }
    public void setAccessTtlSeconds(long accessTtlSeconds) { this.accessTtlSeconds = accessTtlSeconds; }

    public long getRefreshTtlDays() { return refreshTtlDays; }
    public void setRefreshTtlDays(long refreshTtlDays) { this.refreshTtlDays = refreshTtlDays; }

    public long getSessionIdleTimeoutMinutes() { return sessionIdleTimeoutMinutes; }
    public void setSessionIdleTimeoutMinutes(long sessionIdleTimeoutMinutes) { this.sessionIdleTimeoutMinutes = sessionIdleTimeoutMinutes; }

    public String getCorsOrigins() { return corsOrigins; }
    public void setCorsOrigins(String corsOrigins) { this.corsOrigins = corsOrigins; }

    public boolean isSeedDemoData() { return seedDemoData; }
    public void setSeedDemoData(boolean seedDemoData) { this.seedDemoData = seedDemoData; }

    public int getRateLimitAuth() { return rateLimitAuth; }
    public void setRateLimitAuth(int rateLimitAuth) { this.rateLimitAuth = rateLimitAuth; }

    public int getRateLimitAnon() { return rateLimitAnon; }
    public void setRateLimitAnon(int rateLimitAnon) { this.rateLimitAnon = rateLimitAnon; }
}
