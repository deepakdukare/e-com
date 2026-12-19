package com.commercecore.config;

import com.commercecore.domain.Enums.UserRole;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.util.Arrays;

@Component
@ConfigurationProperties(prefix = "app")
public class AppProperties {

    private String jwtSecret = "";
    private String jwtPreviousSecret = "";
    private String aesKey = "";
    private long accessTtlSeconds = 900;
    private long refreshTtlDays = 7;
    private long sessionIdleTimeoutMinutes = 30;
    private String corsOrigins = "http://localhost:5173,http://127.0.0.1:5173";
    private boolean seedDemoData = false;
    private boolean cookieSecure = false;
    private int rateLimitAuth = 1000;
    private int rateLimitAnon = 100;
    private String redisHost = "";
    private int redisPort = 6379;
    private String redisPassword = "";
    private boolean amqpEnabled = false;
    private String mfaEnforcedRoles = "";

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

    public boolean isCookieSecure() { return cookieSecure; }
    public void setCookieSecure(boolean cookieSecure) { this.cookieSecure = cookieSecure; }

    public int getRateLimitAuth() { return rateLimitAuth; }
    public void setRateLimitAuth(int rateLimitAuth) { this.rateLimitAuth = rateLimitAuth; }

    public int getRateLimitAnon() { return rateLimitAnon; }
    public void setRateLimitAnon(int rateLimitAnon) { this.rateLimitAnon = rateLimitAnon; }

    public String getRedisHost() { return redisHost; }
    public void setRedisHost(String redisHost) { this.redisHost = redisHost; }

    public int getRedisPort() { return redisPort; }
    public void setRedisPort(int redisPort) { this.redisPort = redisPort; }

    public String getRedisPassword() { return redisPassword; }
    public void setRedisPassword(String redisPassword) { this.redisPassword = redisPassword; }

    public boolean isAmqpEnabled() { return amqpEnabled; }
    public void setAmqpEnabled(boolean amqpEnabled) { this.amqpEnabled = amqpEnabled; }

    public String getMfaEnforcedRoles() { return mfaEnforcedRoles; }
    public void setMfaEnforcedRoles(String mfaEnforcedRoles) { this.mfaEnforcedRoles = mfaEnforcedRoles; }

    public boolean isMfaRequiredForRole(UserRole role) {
        if (role == null || mfaEnforcedRoles == null || mfaEnforcedRoles.isBlank()) {
            return false;
        }
        return Arrays.stream(mfaEnforcedRoles.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .anyMatch(r -> r.equalsIgnoreCase(role.name()));
    }
}
