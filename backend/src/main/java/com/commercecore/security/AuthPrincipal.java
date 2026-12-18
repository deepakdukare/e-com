package com.commercecore.security;

import java.util.List;

public record AuthPrincipal(
        String sub,
        String email,
        String name,
        String tenantId,
        String vendorId,
        String role,
        List<String> roles,
        List<String> permissions,
        List<String> assignedWarehouseIds
) {
    public boolean hasPermission(String perm) {
        return permissions != null && (permissions.contains("*") || permissions.contains(perm));
    }

    public boolean isAdmin() {
        return "ADMIN".equals(role);
    }

    public boolean isCustomer() {
        return "CUSTOMER".equals(role);
    }
}
