package com.commercecore.security;

import com.commercecore.domain.Enums.UserRole;
import com.commercecore.exception.ApiException;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

@Component
public class RbacGuard {

    public static final String PRODUCTS_READ = "products:read";
    public static final String PRODUCTS_WRITE = "products:write";
    public static final String PRODUCTS_PRICE_WRITE = "products:price_write";
    public static final String INVENTORY_READ = "inventory:read";
    public static final String INVENTORY_WRITE = "inventory:write";
    public static final String ORDERS_READ = "orders:read";
    public static final String ORDERS_WRITE = "orders:manage";
    public static final String ORDERS_CREATE = "orders:create";
    public static final String SHIPMENTS_WRITE = "shipments:create";
    public static final String ANALYTICS_READ = "analytics:read";
    public static final String VENDORS_MANAGE = "vendors:manage";
    public static final String AUDIT_READ = "audit:read";
    public static final String SYSTEM_MANAGE = "system:manage";

    private static final Map<UserRole, List<String>> ROLE_PERMISSIONS = Map.of(
            UserRole.ADMIN, List.of(
                    "*",
                    PRODUCTS_READ, PRODUCTS_WRITE, PRODUCTS_PRICE_WRITE,
                    INVENTORY_READ, INVENTORY_WRITE,
                    ORDERS_READ, ORDERS_WRITE, ORDERS_CREATE,
                    SHIPMENTS_WRITE, ANALYTICS_READ, VENDORS_MANAGE, AUDIT_READ, SYSTEM_MANAGE
            ),
            UserRole.VENDOR_OWNER, List.of(
                    PRODUCTS_READ, PRODUCTS_WRITE, PRODUCTS_PRICE_WRITE,
                    INVENTORY_READ, INVENTORY_WRITE,
                    ORDERS_READ, ORDERS_WRITE, ORDERS_CREATE,
                    SHIPMENTS_WRITE, ANALYTICS_READ, AUDIT_READ
            ),
            UserRole.VENDOR_MANAGER, List.of(
                    PRODUCTS_READ,
                    INVENTORY_READ,
                    ORDERS_READ, ORDERS_WRITE, ORDERS_CREATE,
                    SHIPMENTS_WRITE, ANALYTICS_READ
            ),
            UserRole.WAREHOUSE_MANAGER, List.of(
                    PRODUCTS_READ,
                    INVENTORY_READ, INVENTORY_WRITE,
                    ORDERS_READ, SHIPMENTS_WRITE, ANALYTICS_READ
            ),
            UserRole.CUSTOMER, List.of(
                    PRODUCTS_READ,
                    ORDERS_READ, ORDERS_CREATE
            )
    );

    public List<String> permissionsFor(UserRole role) {
        return ROLE_PERMISSIONS.getOrDefault(role, List.of());
    }

    public AuthPrincipal requireAuthenticated(AuthPrincipal user) {
        if (user == null) {
            throw ApiException.unauthorized("Authentication required");
        }
        return user;
    }

    public void requirePermission(AuthPrincipal user, String permission) {
        requireAuthenticated(user);
        if (!user.hasPermission(permission)) {
            throw ApiException.forbidden("Missing required permission: " + permission);
        }
    }

    public void requireAnyRole(AuthPrincipal user, UserRole... roles) {
        requireAuthenticated(user);
        for (UserRole r : roles) {
            if (r.name().equals(user.role())) {
                return;
            }
        }
        throw ApiException.forbidden("Insufficient role privileges");
    }

    public void enforceVendorScope(AuthPrincipal user, String vendorId, boolean allowCustomerRead) {
        requireAuthenticated(user);
        if (user.isAdmin()) return;
        if (allowCustomerRead && user.isCustomer()) return;
        if (vendorId != null && !vendorId.equals(user.vendorId())) {
            throw ApiException.forbidden("Cross-tenant access denied");
        }
    }

    public void enforceTenantScope(AuthPrincipal user, String tenantId) {
        requireAuthenticated(user);
        if (user.isAdmin()) return;
        if (tenantId != null && !tenantId.equals(user.tenantId())) {
            throw ApiException.forbidden("Cross-tenant access denied for tenant " + tenantId);
        }
    }

    public void enforceWarehouseScope(AuthPrincipal user, String warehouseId) {
        requireAuthenticated(user);
        if ("WAREHOUSE_MANAGER".equals(user.role())) {
            List<String> assigned = user.assignedWarehouseIds();
            if (assigned == null || assigned.isEmpty() || !assigned.contains(warehouseId)) {
                throw ApiException.forbidden("Warehouse access denied for " + warehouseId);
            }
        }
    }
}
