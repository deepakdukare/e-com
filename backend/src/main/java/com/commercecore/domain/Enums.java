package com.commercecore.domain;

public class Enums {

    public enum UserRole {
        ADMIN,
        VENDOR_OWNER,
        VENDOR_MANAGER,
        WAREHOUSE_MANAGER,
        CUSTOMER
    }

    public enum ProductStatus {
        DRAFT,
        ACTIVE,
        ARCHIVED
    }

    public enum InventoryState {
        IN_STOCK,
        LOW_STOCK,
        OUT_OF_STOCK,
        DISCONTINUED,
        RESERVED
    }

    public enum MovementType {
        INBOUND,
        OUTBOUND,
        TRANSFER,
        RESERVED,
        RELEASE,
        ADJUSTMENT
    }

    public enum OrderStatus {
        PENDING,
        CONFIRMED,
        PROCESSING,
        READY_TO_SHIP,
        SHIPPED,
        DELIVERED,
        CANCELLED,
        FAILED,
        RETURNED
    }
}
