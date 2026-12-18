package com.commercecore.security;

public final class TenantContext {

    public static final String PLATFORM_TENANT = "platform";
    private static final ThreadLocal<String> CURRENT_TENANT = new ThreadLocal<>();

    private TenantContext() {}

    public static void setTenantId(String tenantId) {
        if (tenantId == null || tenantId.isBlank()) {
            CURRENT_TENANT.set(PLATFORM_TENANT);
        } else {
            CURRENT_TENANT.set(tenantId);
        }
    }

    public static String getTenantIdOrPlatform() {
        String val = CURRENT_TENANT.get();
        return (val == null || val.isBlank()) ? PLATFORM_TENANT : val;
    }

    public static void clear() {
        CURRENT_TENANT.remove();
    }
}
