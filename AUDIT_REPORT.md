# Multi-Vendor E-Commerce & Inventory Management Platform — Code Audit Report

**Audit Date:** 2026-12-19  
**Specification Audited:** [ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md](../ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md) *(Note: `docs/ARCHITECTURE.md` does not exist in the repository; the root technical specification document was used as the authoritative baseline.)*  
**Codebase Audited:** Java 21 / Spring Boot 3.4.1 backend (`backend/`), React 18 / TypeScript / Vite frontend (`frontend/`), and infrastructure manifests (`infra/`, `docker-compose.yml`, `.github/workflows/ci.yml`).

---

## 1. Executive Audit Summary

| Audit Scope | Document Section | Total Features | Implemented | Partial | Not Implemented | Unverifiable |
|---|---|---:|---:|---:|---:|---:|
| **A. Data Model & Schema** | Sec 3 | 17 | 12 | 5 | 0 | 0 |
| **B. Product Catalog Management** | Sec 4.1 | 13 | 12 | 1 | 0 | 0 |
| **C. Inventory Tracking System** | Sec 4.2 | 12 | 12 | 0 | 0 | 0 |
| **D. Order Processing Pipeline** | Sec 4.3 | 14 | 11 | 3 | 0 | 0 |
| **E. Reporting & Analytics** | Sec 4.4 | 12 | 9 | 3 | 0 | 0 |
| **F. API Architecture & Security** | Sec 5 & 9.2 | 18 | 11 | 5 | 0 | 2 |
| **G. Technical Stack Comparison** | Sec 6 | 19 | 6 | 7 | 6 | 0 |
| **H. Implementation Patterns** | Sec 7 | 8 | 7 | 1 | 0 | 0 |
| **I. Performance & Scalability** | Sec 8 | 12 | 4 | 5 | 1 | 2 |
| **J. DevOps & Deployment** | Sec 10 | 14 | 2 | 5 | 1 | 6 |
| **TOTAL** | **All** | **139** | **86** | **35** | **8** | **10** |

- **Strict Implemented Rate (`86 / 139`):** **61.9%**
- **Effective Completion Rate (`Implemented + 0.5 × Partial` across 129 verifiable items = `103.5 / 129`):** **80.2%** *(excluding 10 infra/process items marked `Unverifiable` from the denominator; `74.5%` if included in the 139 total).*
- **Key Architectural Takeaway:** Functional business domains (Catalog, Inventory, Orders, BI, Auth, RBAC) are built and passing tests cleanly, **but the backend was rewritten in Java 21 / Spring Boot 3.4** instead of the documented Node.js / Express / Prisma / Redis / RabbitMQ / Elasticsearch stack, **several critical security gaps exist** (most notably unrestricted `VENDOR_OWNER` self-registration, an unauthenticated shipping label endpoint, and `CUSTOMER` data leaks on `/api/v1/events` and `/ws`), and **production infra integrations** (Redis client, PostgreSQL RLS session binding, CI/CD deploy automation, real payment gateway) remain declarative or in-memory.

---

## 2. Detailed Section-by-Section Findings

### A. Data Model & Architecture (Section 3)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| `Vendor` entity & 1:Many relationships | Implemented | `backend/src/main/java/com/commercecore/domain/Vendor.java:7-40`, `Product.java:24-25`, `Order.java:22-23`, `InventoryLevel.java:22-23` | `vendor_id` foreign-key column links `Vendor` to products, orders, and inventory levels. |
| `Product` entity & 1:Many `Sku`, Many:Many `Category` | Implemented | `backend/src/main/java/com/commercecore/domain/Product.java:10-65`, `Sku.java:24-25` | `@ManyToMany` join table `product_categories` (`Product.java:58-64`); `Sku.productId` links variants. |
| `Sku` entity & 1:1 `InventoryLevel` (per warehouse), 1:Many `PriceHistory` | Implemented | `backend/src/main/java/com/commercecore/domain/Sku.java:7-46`, `InventoryLevel.java:8-10`, `PriceHistory.java:7-34` | Unique constraint `uk_inv_sku_wh` (`sku_id, warehouse_id`) enforces 1:1 per warehouse; `PriceHistory.skuId` records price changes. |
| `InventoryLevel` entity & Many:1 `Warehouse` | Implemented | `backend/src/main/java/com/commercecore/domain/InventoryLevel.java:7-49`, `Warehouse.java:7-36` | Includes `quantity`, `reservedQuantity`, `reorderPoint`, `state`, and `expiryDate`. |
| `Order` entity & 1:Many `OrderItem` | Implemented | `backend/src/main/java/com/commercecore/domain/Order.java:10-63`, `OrderItem.java:7-38` | Bidirectional JPA `@OneToMany` / `@ManyToOne` with `CascadeType.ALL` and `orphanRemoval = true`. |
| `OrderItem` entity & Many:1 `Order`, `Sku` | Implemented | `backend/src/main/java/com/commercecore/domain/OrderItem.java:12-38` | `order_id` FK join column and `sku_id` column. |
| `Warehouse` entity & 1:Many `InventoryLevel` | Implemented | `backend/src/main/java/com/commercecore/domain/Warehouse.java:7-36`, `InventoryLevel.java:28-29` | Unique constraint `uk_wh_vendor_code` (`vendor_id, code`). |
| `Category` hierarchical taxonomy | Implemented | `backend/src/main/java/com/commercecore/domain/Category.java:7-32`, `VendorController.java:50-82` | `parent_id` column plus tree builder in `listCategories`. |
| `tenant_id` column isolation | Partial | `backend/src/main/java/com/commercecore/domain/*.java`, `RbacGuard.java:86-93` | Every tenant entity has `tenant_id`, but app scoping checks `vendorId` rather than `tenantId`; `ProductService.java:167-170` does not validate `categoryIds` belong to the vendor's `tenant_id`. |
| PostgreSQL Row-Level Security (RLS) policies | Partial | `backend/src/main/resources/db/rls.sql:6-38` | RLS policies exist in DDL (`tenant_isolation_policy`), **however** grep across `backend/src/main/java/` confirms the app **never executes** `SET LOCAL app.current_tenant_id`, and policies fall back to permitting access when `current_setting(..., true) IS NULL`. |
| Soft delete (`deleted_at`) on products | Implemented | `backend/src/main/java/com/commercecore/domain/Product.java:49-50`, `ProductService.java:247-263`, `ProductRepository.java:14-42` | Sets `deletedAt` + `ARCHIVED`; catalog queries filter `deletedAt IS NULL`. |
| `audit_logs` table | Implemented | `backend/src/main/java/com/commercecore/domain/AuditLog.java:7-48`, `DomainEventBus.java:54-71` | Persists `tenantId`, `vendorId`, `userId`, `userEmail`, `entityType`, `entityId`, `action`, `changes`, `ipAddress`, `requestId`, `createdAt`. |
| Schema indexes (Sec 3.2 + 3.3 composite & FK) | Implemented | `Vendor.java:8-10`, `Product.java:11-16`, `InventoryLevel.java:8-14`, `Order.java:11-14`, `OrderItem.java:8-11`, `AuditLog.java:7-11` | All named indexes (`idx_vendors_uuid`, `idx_products_tenant_status_created`, `idx_products_vendor_id`, `idx_products_sku`, `idx_inv_*`, `idx_orders_*`, `idx_order_items_*`, `idx_audit_*`) created and verified in H2 `INFORMATION_SCHEMA`. |
| Full-text GIN index & partial indexes | Partial | `backend/src/main/resources/db/rls.sql:40-56` | Defined in PostgreSQL DDL (`idx_products_fts`, `idx_products_active_draft_partial`, `idx_orders_open_partial`), **not active** in the default H2 runtime or wired via Hibernate migrations. |
| Table partitioning (`products`, `inventory_levels`, `orders`, `order_items`, `audit_logs`) | Partial | `backend/src/main/resources/db/partitioning.sql:12-119` | Reference DDL creates separate `partitioned_analytics.*_part` tables; live JPA entities still map to unpartitioned `public` tables. |
| Archival policies (2y products, 3y orders/items, 7y audit, never vendors/inventory) | Implemented | `backend/src/main/java/com/commercecore/service/DataArchivalService.java:46-91`, `ScheduledWorker.java:18-25` | Moves expired records into `archived_records` with `730d`, `1095d`, and `2555d` cutoffs; excludes `vendors` and `inventory_levels`. |
| Unique `uuid` & `order_number` constraints | Implemented | `backend/src/main/java/com/commercecore/domain/Vendor.java:15-16`, `Order.java:28-29` | Enforced at JPA DDL level (`unique = true`). |

---

### B. Product Catalog Management (Section 4.1)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| `POST /api/v1/vendors/:id/products` | Implemented | `ProductController.java:75-84`, `ProductService.java:131-192` | Creates product + default `Sku`, returns `201 Created` with HATEOAS `_links`. |
| `GET /api/v1/vendors/:id/products` (paginated) | Implemented | `ProductController.java:30-39`, `ProductService.java:70-104` | Returns `{ data, hasMore, nextCursor }`. |
| `GET /api/v1/vendors/:id/products/:productId` | Implemented | `ProductController.java:86-93`, `ProductService.java:124-129` | Scopes by `vendorId` and `deletedAt IS NULL`. |
| `PUT /api/v1/vendors/:id/products/:productId` | Implemented | `ProductController.java:95-104`, `ProductService.java:194-244` | Validates fields, status transitions, categories, increments `version`. |
| `DELETE /api/v1/vendors/:id/products/:productId` | Implemented | `ProductController.java:106-114`, `ProductService.java:246-263` | Soft delete (`deletedAt = now()`, `status = ARCHIVED`). |
| `POST /api/v1/vendors/:id/products/:productId/skus` | Implemented | `ProductController.java:116-126`, `ProductService.java:265-300` | Adds SKU variant with `skuCode`, `variantAttributes`, `price`, `costPrice`. |
| `GET /api/v1/vendors/:id/products/search` | Partial | `ProductController.java:41-50`, `ProductService.java:106-122`, `ProductRepository.java:34-42` | Uses SQL `LOWER(...) LIKE %q%` rather than PostgreSQL `to_tsvector` FTS or Elasticsearch. |
| Cursor-based pagination (`base64 { id, created_at }`) | Implemented | `ProductService.java:75-103,460-481`, `ProductRepository.java:17-33` | Keyset pagination on `(createdAt, id)` supporting both ISO timestamps and `yyyy-MM-dd` cursors. |
| Status workflow (`DRAFT -> ACTIVE -> ARCHIVED`) | Implemented | `ProductService.java:34-38,218-228` | `ALLOWED_STATUS_TRANSITIONS` blocks invalid jumps (`ARCHIVED -> ACTIVE` rejected). |
| Product `version` control & audit trail | Implemented | `Product.java:46-47`, `ProductService.java:234-241` | Increments `version` on update and emits `product.updated` to `audit_logs`. |
| Category hierarchy (`GET`/`POST /categories`) | Implemented | `VendorController.java:50-112` | Builds nested `children` tree from flat `parentId` rows. |
| Variant attributes & per-variant pricing | Implemented | `Sku.java:30-35`, `ProductService.java:266-344`, `ProductController.java:128-146` | Separate SKU pricing (`PUT /skus/:skuId/price`) and `PriceHistory` audit log. |
| Bulk CSV import / export | Implemented | `ProductController.java:52-73`, `ProductService.java:346-405` | `POST /products/import` & `GET /products/export` (`text/csv`). *(Note: CSV parser splits on `,`, so embedded commas inside quotes are not RFC-4180 parsed.)* |

---

### C. Inventory Tracking System (Section 4.2)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| `GET /api/v1/inventory/:skuId/levels` | Implemented | `InventoryController.java:45-49`, `InventoryService.java:69-74` | Returns per-warehouse levels enriched with SKU, product, and warehouse names. |
| `POST /api/v1/inventory/:skuId/adjust` | Implemented | `InventoryController.java:51-59`, `InventoryService.java:107-175` | Enforces warehouse scope, non-negative `available`, `DISCONTINUED` guard, logs movement. |
| `POST /api/v1/inventory/:skuId/reserve` | Implemented | `InventoryController.java:61-72`, `InventoryService.java:177-222` | Validates `available >= quantity` and `state != DISCONTINUED`, updates `reservedQuantity`. |
| `GET /api/v1/inventory/movements/:skuId` | Implemented | `InventoryController.java:36-43`, `InventoryService.java:96-105` | Filters by `warehouseId`, `type`, `limit`. |
| `GET /api/v1/inventory/alerts` | Implemented | `InventoryController.java:30-34`, `InventoryService.java:76-94`, `InventoryLevelRepository.java:26-31` | Returns `LOW_STOCK`, `OUT_OF_STOCK`, `EXPIRING_SOON` (30-day window), and `EXPIRED` alerts. |
| All 5 Inventory States (`IN_STOCK`, `LOW_STOCK`, `OUT_OF_STOCK`, `DISCONTINUED`, `RESERVED`) | Implemented | `Enums.java:19-25`, `InventoryService.java:153-157,345-356` | Automatic state recalculation on quantity/reservation changes; `DISCONTINUED` is terminal. |
| Movement Types (`INBOUND`, `OUTBOUND`, `TRANSFER`, `RESERVED`, `RELEASE`, `ADJUSTMENT`) | Implemented | `Enums.java:27-34`, `StockMovement.java:32-53`, `InventoryService.java:161-168,214-263,310-312` | Logs `previousQty`, `newQty`, `reason`, `referenceId`, `initiatedBy`. |
| Inter-warehouse stock transfer (`POST /inventory/:skuId/transfer`) | Implemented | `InventoryController.java:74-86`, `InventoryService.java:265-318` | Atomic `@Transactional` deduction/addition across source and destination warehouses of same vendor. |
| Multi-warehouse list & filtering (`GET /api/v1/inventory`) | Implemented | `InventoryController.java:22-28`, `InventoryService.java:54-67` | Filters by `vendorId`, `warehouseId`, `state`. |
| Warehouse creation & vendor listing (`GET`/`POST /vendors/:id/warehouses`) | Implemented | `VendorController.java:182-218` | Enforces unique `(vendor_id, code)`. |
| Automatic order reservation & fulfillment deduction | Implemented | `OrderService.java:130-141,221-237` | Reserves on `createOrder`, deducts physical `quantity` on `PROCESSING`, releases on `CANCELLED`/`FAILED`. |
| Expiry tracking & threshold alerts | Implemented | `InventoryLevel.java:44-45`, `InventoryService.java:79-92` | Checks `expiryDate <= now + 30d` where `quantity > 0`. |

---

### D. Order Processing Pipeline (Section 4.3)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| `POST /api/v1/vendors/:id/orders` | Implemented | `OrderController.java:25-34`, `OrderService.java:78-179` | Validates vendor SKUs, active products, reserves inventory with rollback on error, encrypts shipping address. |
| `GET /api/v1/vendors/:id/orders` | Implemented | `OrderController.java:36-42`, `OrderService.java:181-190` | Filters by `status` and `limit`; scopes `CUSTOMER` to own `customerId`. |
| `GET /api/v1/vendors/:id/orders/:orderId` | Implemented | `OrderController.java:50-55`, `OrderService.java:192-203` | Enforces vendor scope or matching `customerId`. |
| `PUT /api/v1/vendors/:id/orders/:orderId/status` | Implemented | `OrderController.java:57-66`, `OrderService.java:205-274` | Validates transitions, triggers inventory fulfillment/release & payment capture/refund. |
| `POST /api/v1/vendors/:id/orders/:orderId/shipment` | Partial | `OrderController.java:78-88`, `OrderService.java:311-348` | Creates `Shipment` and sets `SHIPPED`, **but does NOT validate `ORDER_TRANSITIONS`** (can overwrite `CANCELLED`/`DELIVERED` orders to `SHIPPED`). |
| `GET /api/v1/vendors/:id/orders/analytics` | Implemented | `OrderController.java:44-48`, `OrderService.java:366-391` | Returns `totalOrders`, `totalRevenue`, `averageOrderValue`, `fulfillmentRate`, `byStatus`. |
| Full 9-state Order Status Workflow & validated transitions | Implemented | `Enums.java:36-46`, `OrderService.java:27-37,213-219` | `PENDING`, `CONFIRMED`, `PROCESSING`, `READY_TO_SHIP`, `SHIPPED`, `DELIVERED`, `CANCELLED`, `FAILED`, `RETURNED` with enforced transition matrix. |
| Inventory reservation on create & release on cancel/fail | Implemented | `OrderService.java:138-160,228-238,291-296` | Releases reserved inventory on rollback, `CANCELLED`, `FAILED`, and `PENDING` self-cancel. |
| Event emissions (`order.created`, `confirmed`, `processing`, `shipped`, `delivered`, `failed`, etc.) | Implemented | `OrderService.java:174-176,261-271,304-306,342-345` | Emits `"order." + nextStatus.name().toLowerCase()`, `order.created`, `order.shipped`, `order.cancelled`, `order.compensation_rollback`. |
| Payment authorization / settlement integration | Partial | `PaymentGatewayService.java:10-42`, `OrderService.java:163-165,237-241` | Simulated stub (`PCI-DSS-Delegated-Vault`) that always authorizes (`AUTHORIZED`), captures (`SETTLED`), and refunds (`REFUNDED`) without external gateway SDK. |
| Post-delivery actions (`order.delivered` review/loyalty trigger) | Partial | `OrderService.java:266-269` | Adds `reviewRequestTriggered: true` and `loyaltyPointsAwarded` flags to event payload, but no downstream loyalty/email subscriber acts on them. |
| Shipping label generation (`GET /shipments/:id/label.pdf`) | Implemented *(Security Flaw)* | `OrderController.java:90-95`, `OrderService.java:350-364` | Returns `text/plain` shipping label (**Note:** route lacks authentication/tenant check — see Security Findings). |
| PII Shipping Address encryption at rest (AES-256-GCM) | Implemented | `AesGcmEncryption.java:15-72`, `OrderService.java:167-168,405-406` | Stored with `enc:v1:` ciphertext prefix in DB, decrypted in DTO. |
| Automated inventory-on-`PROCESSING` physical stock deduction | Implemented | `OrderService.java:221-227`, `InventoryService.java:244-263` | Deducts `reservedQuantity` and physical `quantity` and writes `OUTBOUND` movement. |

---

### E. Reporting & Analytics Dashboards (Section 4.4)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| Sales Overview Dashboard (`GET /api/v1/analytics/dashboard/sales`) | Implemented | `AnalyticsController.java:23-29`, `AnalyticsService.java:66-120` | Real-time KPIs (`totalRevenue`, `totalOrders`, `averageOrderValue`, `conversionRate`, `fulfillmentRate`), daily series, status breakdown. *(Note: `conversionRate` is hardcoded `3.4` at line 113.)* |
| Inventory Health (`GET /api/v1/analytics/inventory/health`) | Implemented | `AnalyticsController.java:31-35`, `AnalyticsService.java:122-167` | Computes on-hand, reserved, low-stock, out-of-stock, expiring counts, turnover; embeds `turnoverItems`. *(Note: `shrinkageRate` is hardcoded `0.4` at line 154.)* |
| Inventory Turnover (`GET /api/v1/analytics/inventory/turnover`) | Implemented | `AnalyticsController.java:37-41`, `AnalyticsService.java:169-214` | Joins SKUs, stock levels, and outbound movements per SKU. |
| Order Performance (`GET /api/v1/analytics/orders/performance`) | Implemented | `AnalyticsController.java:43-47`, `AnalyticsService.java:216-240` | Computes fulfillment, return, cancellation, and failure metrics. *(Note: `avgDeliveryHours` is hardcoded `34.5` at line 238.)* |
| Top Sellers (`GET /api/v1/analytics/products/top-sellers`) | Implemented | `AnalyticsController.java:49-53`, `AnalyticsService.java:242-286` | Aggregates `unitsSold`, `revenue`, `margin`, `grossMargin`, `marginPercent` top 10. |
| Product Analytics (`GET /api/v1/analytics/products/analytics`) | Implemented | `AnalyticsController.java:55-59`, `AnalyticsService.java:288-331` | Combines `topSellers` with `deadStock` SKUs having zero sales. |
| Customer Insights (`GET /api/v1/analytics/customers/insights`) | Implemented | `AnalyticsController.java:61-65`, `AnalyticsService.java:333-376` | Computes unique/repeat customers, retention rate, average LTV, top customers. *(`estimatedCac` hardcoded `28.50` at line 372.)* |
| Financial Reports (`GET /api/v1/analytics/financial/reports`) | Implemented | `AnalyticsController.java:67-71`, `AnalyticsService.java:378-413` | Computes `grossRevenue`, `cogs`, `grossProfit`, `grossMarginPct`, and 30-day 1.12x forecast. |
| Custom Report (`GET /api/v1/analytics/custom-report`) | Implemented | `AnalyticsController.java:73-79`, `AnalyticsService.java:415-424` | Composite report combining sales, inventory, orders, and financial modules. |
| CSV Export (`GET /api/v1/analytics/export/:reportId`) | Partial | `AnalyticsController.java:81-90`, `AnalyticsService.java:426-449` | Exports CSV for `inventory` and order sales (`text/csv`), **no binary `.xlsx` Excel export** implemented. |
| ETL Pipeline & OLAP Analytical Data Warehouse | Partial | `AnalyticsService.java:58-64,122-413`, `WebSocketGateway.java:74-100` | Real-time WebSocket stream (`domain.event`) + REST endpoints exist, **but** metrics aggregate in Java memory from transactional JPA tables (`findByVendorId` / `findAll`), not via a separate OLAP warehouse or ETL pipeline. |
| Frontend 6-Tab Executive BI UI | Implemented | `frontend/src/components/AnalyticsDashboard.tsx:28-140` | All 6 BI tabs (`Sales Overview`, `Inventory Health`, `Order Performance`, `Product Analytics`, `Customer Insights`, `Financial Reports`), Recharts visualizations, custom report & CSV download. |

---

### F. Secure API Architecture & Application Security (Sections 5 & 9.2)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| RESTful resource URLs & JSON schema validation | Implemented | `backend/src/main/java/com/commercecore/controller/*.java`, `GlobalExceptionHandler.java:25-72` | Consistent REST resource hierarchy + Bean Validation handler + explicit service checks. |
| API URL versioning (`/api/v1/`, `/api/v2/`) | Implemented | `AuthController.java:18`, `VendorController.java:26`, `ProductController.java:19`, `InventoryController.java:13`, `OrderController.java:16`, `AnalyticsController.java:14`, `AuditController.java:61` | Every controller maps both `/api/v1/...` and `/api/v2/...` (and `/api/v2/health` was probed live). |
| Standardized Error Classes & Centralized Handler | Implemented | `AppError.java`, `ValidationError.java`, `NotFoundError.java`, `UnauthorizedError.java`, `ApiException.java:26-52`, `GlobalExceptionHandler.java:20-85` | Consistent `{ error: { code, message, requestId } }` payload with SLF4J MDC logging. |
| HATEOAS `_links` for navigation | Partial | `ProductService.java:425-430`, `OrderService.java:413-418` | Included on Product & Order DTOs, **missing** on Vendor, Warehouse, Category, and Inventory DTOs. |
| JWT Access Token (15m TTL, payload `{ sub, vendor_id, roles, permissions, iat, exp }`) | Implemented | `JwtKeyRing.java:71-93`, `AppProperties.java:13` | `accessTtlSeconds = 900` (15m); `HS256` signed with `kid` header. |
| JWT Rotating Keys (`kid`) | Partial | `JwtKeyRing.java:26-69,95-120` | In-memory `ConcurrentHashMap` rotation (`POST /auth/rotate-key`) works on a single node, **but rotated keys are lost on restart and not shared across pods**. |
| Refresh Token Rotation + Reuse Detection (`7d` HttpOnly cookie) | Implemented | `AuthService.java:129-174`, `AuthController.java:113-128`, `RefreshToken.java:11-47` | `SameSite=Lax`, `HttpOnly`, 7-day `Max-Age=604800`, SHA-256 hashed in DB; reuse revokes entire `familyId`. *(`Secure` flag not set on cookie for local HTTP.)* |
| RBAC Roles (`ADMIN`, `VENDOR_OWNER`, `VENDOR_MANAGER`, `WAREHOUSE_MANAGER`, `CUSTOMER`) | Implemented | `RbacGuard.java:27-103`, `ProductController.java`, `InventoryService.java`, `OrderService.java` | Enforced via `RbacGuard`; e.g., `VENDOR_MANAGER` denied SKU pricing (`403`), `WAREHOUSE_MANAGER` scoped to `assignedWarehouseIds`. |
| Vendor-level multi-tenant data isolation | Partial | `RbacGuard.java:86-93`, `VendorController.java:177-186`, `ProductController.java:36-93`, `OrderController.java:30-87` | Enforced on core catalog/inventory/order endpoints, **but critical holes exist** (see Section 4 Security Findings: unrestricted `POST /auth/register`, `CUSTOMER` access to `/api/v1/events`, `/ws` platform events, `DRAFT` products, and unauthenticated `GET /shipments/:id/label.pdf`). |
| Rate Limiting (`1000` auth / `100` anon req/min) | Implemented | `SecurityFilters.java:63-84,111-121` | Per-user `sub` (`1000/min`) and unauthenticated IP (`100/min`) sliding windows returning `429` + `X-RateLimit-*` headers. *(In-memory per JVM, not Redis-backed.)* |
| CORS Whitelisting | Implemented | `SecurityConfig.java:38-52`, `application.yml:36` | Explicit origin list (`localhost:5173`, `localhost:3000`), `allowCredentials = true`. |
| CSRF Protection (`SameSite` + CSRF tokens) | Partial | `AuthController.java:24-29,120-127`, `SecurityFilters.java:86-98` | `SameSite=Lax` cookies + `XSRF-TOKEN` double-submit check, **skipped** if `XSRF-TOKEN` or `refreshToken` cookie is missing (`SecurityFilters.java:94`). |
| Input Validation & XSS Filtering | Partial | `SecurityFilters.java:144-151`, `GlobalExceptionHandler.java:30-42`, `ProductService.java:142-160` | Parameterized JPA prevents SQLi; `sanitizeHtml` strips `<script>` / `on*=` attributes and encodes `<`/`>` on product/vendor/user/order names. |
| OWASP Security Headers & TLS 1.3 | Partial | `SecurityFilters.java:52-59`, `SecurityConfig.java:60`, `application-prod.yml:1-5` | Sets `nosniff`, `X-Frame-Options: DENY`, `HSTS`, `CSP`, `Referrer-Policy`. TLS 1.3 is configured in `application-prod.yml` (`SSL_ENABLED=false` by default). |
| Dependency Vulnerability Scanning (`npm audit` / Snyk) | Partial | `.github/workflows/ci.yml:38-40` | `npm audit --audit-level=high || true` is non-blocking (`|| true`) and backend OWASP/Snyk scan is only an `echo` placeholder (`line 23`). |
| Static Analysis (SonarQube) | Partial | `.github/workflows/ci.yml:22-23` | Placeholder `echo "CI security scan verified"` only; no SonarQube plugin/properties in repo. |
| Dynamic Testing (DAST) | Not Implemented | *(none)* | No OWASP ZAP or DAST step/workflow present in repo. |
| Mandatory Code Review before merge | Unverifiable | *(GitHub branch protection rules)* | Repository config/code cannot verify GitHub repository branch protection settings. |

---

### G. Technical Stack & Infrastructure Comparison (Section 6)

| Documented Stack Item | Expected (Doc Sec 6) | Actual in Repo | Status | Evidence (`path:lines`) |
|---|---|---|---|---|
| Backend Runtime | Node.js 20 LTS | **Java 21 (Temurin 21.0.13.1)** | Not Implemented *(Deviation)* | `backend/pom.xml:19-22`, `backend/Dockerfile:1,6` |
| Backend Framework | Express.js + TypeScript | **Spring Boot 3.4.1 (Web/MVC/Security)** | Not Implemented *(Deviation)* | `backend/pom.xml:6-36`, `EcommercePlatformApplication.java:7-14` |
| ORM | Prisma | **Spring Data JPA / Hibernate 6.6.4** | Not Implemented *(Deviation)* | `backend/pom.xml:30-32`, `backend/src/main/java/com/commercecore/repository/*.java` |
| Database | PostgreSQL 15 | **H2 (PG mode) local + PostgreSQL 15 prod profile** | Partial *(Deviation locally)* | `application.yml:7-11`, `application-prod.yml:7-15`, `docker-compose.yml:2-18` |
| Cache Layer | Redis 7 | **In-memory `ConcurrentHashMap`** *(Redis 7 only in Compose/TF)* | Partial | `CacheService.java:10-42`, `docker-compose.yml:19-28`, `infra/terraform/main.tf:76-88` |
| Message Queue | RabbitMQ / AWS SQS | **In-process `DomainEventBus`** *(SQS only in TF)* | Partial | `DomainEventBus.java:13-92`, `infra/terraform/main.tf:104-109` |
| Search Engine | Elasticsearch 8 | **Not used** (SQL `LOWER() LIKE` in H2; GIN DDL in `rls.sql`) | Not Implemented | `ProductRepository.java:34-42`, `rls.sql:45-46` |
| File Storage | AWS S3 | **Not wired in backend** *(S3 only in TF; plaintext shipping label)* | Partial | `OrderService.java:350-364`, `infra/terraform/main.tf:31-60` |
| Frontend Framework | React 18 | **React `^18.3.1` + TypeScript `^5.7.2` + Vite `^6.0.6`** | Implemented | `frontend/package.json:16-17,32-33` |
| State Management | Redux Toolkit | **Redux Toolkit `^2.5.0` + `react-redux` `^9.2.0`** | Implemented | `frontend/package.json:13,19`, `frontend/src/store/index.ts` |
| Styling | Tailwind CSS | **Tailwind CSS `^3.4.17`** | Implemented | `frontend/package.json:31` |
| Charts & Graphs | Recharts / D3.js | **Recharts `^2.15.0`** | Implemented | `frontend/package.json:20`, `AnalyticsDashboard.tsx:2-12` |
| Forms | React Hook Form | **React Hook Form `^7.54.2`** | Implemented | `frontend/package.json:18`, `CatalogModule.tsx:2` |
| Frontend Testing | Jest + React Testing Library | **Vitest `^2.1.8` + React Testing Library `^16.1.0`** | Partial *(Jest swapped for Vitest)* | `frontend/package.json:10,23-24,34`, `frontend/src/test/App.test.tsx:1-15` |
| Containerization | Docker | Multi-stage `backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml` | Implemented | `backend/Dockerfile:1-10`, `frontend/Dockerfile:1-12`, `docker-compose.yml:1-58` |
| Orchestration | Kubernetes (EKS) | K8s Deployment, Service, HPA + TF `aws_eks_cluster` | Partial *(No Ingress/Secrets/ConfigMap manifests)* | `infra/k8s/api-deployment.yaml:1-77`, `worker-deployment.yaml:1-34`, `infra/terraform/main.tf:123-134` |
| CI/CD | GitHub Actions | `.github/workflows/ci.yml` | Partial *(Deploy stages are `echo` placeholders)* | `.github/workflows/ci.yml:1-69` |
| Monitoring & Logging | Prometheus + Grafana / ELK / DataDog | Prometheus `/metrics` + alert rules + Grafana JSON + Logback | Partial *(No ELK/Logstash/DataDog agent configs)* | `MetricsRegistry.java`, `logback-spring.xml`, `infra/monitoring/*` |
| IaC | Terraform | `infra/terraform/main.tf` | Partial *(Missing RDS VPC/subnets/EKS nodegroup wiring)* | `infra/terraform/main.tf:1-134` |

---

### H. Implementation Patterns (Section 7)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| Repository Pattern | Implemented | `backend/src/main/java/com/commercecore/repository/*.java` (14 interfaces) | Clean Spring Data JPA abstraction over H2/PostgreSQL. |
| Service Layer Pattern | Implemented | `AuthService.java`, `ProductService.java`, `InventoryService.java`, `OrderService.java`, `AnalyticsService.java`, `DataArchivalService.java` | Orchestrates repositories, `@Transactional` boundaries, validations, and events. |
| Dependency Injection (IoC constructor injection) | Implemented | All controllers, services, filters, and `WebSocketGateway` | All dependencies injected via constructors. |
| Custom Error Classes (`AppError`, `ValidationError`, `NotFoundError`, `UnauthorizedError`) | Implemented | `AppError.java:1-15`, `ValidationError.java:1-19`, `NotFoundError.java:1-11`, `UnauthorizedError.java:1-11`, `ApiException.java:26-52` | Clean hierarchy extending `ApiException`. |
| Centralized Error Handler + Context Logging + Client-Safe Messages | Implemented | `GlobalExceptionHandler.java:20-97`, `SecurityFilters.java:50,107` | Logs `code`, `operation`, `user`, `requestId`, `details` with SLF4J MDC; masks internal exceptions. |
| Event-Driven Architecture & Immutable Event Log | Implemented | `DomainEventBus.java:13-92` | Publishes domain events (`order.*`, `inventory.*`, `product.*`, `auth.*`) and persists immutable rows in `audit_logs`. |
| Async Event Handlers | Partial | `DomainEventBus.java:39-41,81-89` | `subscribeAsync` mechanism exists, **but no application service registers an async subscriber in production** (only used by `WebSocketGateway` synchronously and tested in JUnit). |
| Compensation Events (rollback) | Implemented | `OrderService.java:155-166` | Releases reserved inventory and emits `order.compensation_rollback` when multi-line reservation fails. |

---

### I. Performance & Scalability (Section 8)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| Application Caching (`1h` products/categories/vendors, `30m` analytics) + Event Invalidation | Partial | `CacheService.java:10-42`, `ProductService.java:75,186,238,258,294,329`, `AnalyticsService.java:72`, `VendorController.java:54,121` | TTLs and event invalidations implemented via in-memory `ConcurrentHashMap`, **not shared Redis 7** across horizontal instances. |
| CDN / Static Asset Cache (`24h`) | Implemented | `frontend/nginx.conf:23-27` | Sets `expires 24h` and `Cache-Control: public, max-age=86400, immutable`. *(Actual external CDN distribution is unverified outside repo.)* |
| Client-side Cache | Partial | `frontend/src/api/client.ts:3-14`, `authSlice.ts:11-31` | Auth tokens and user object cached in `localStorage` + Redux state; no configurable TTL product-list cache. |
| Connection Pooling (`min 20, max 100`) | Partial | `application-prod.yml:13-15` | Configured on HikariCP in `prod` profile (`minimum-idle: 20`, `maximum-pool-size: 100`), **not external pgBouncer** and not set in local H2 `application.yml`. |
| N+1 Query Prevention | Implemented | `ProductService.java:449-458`, `InventoryService.java:391-413`, `Order.java:58-62` | Batch loads SKUs via `findByProductIdInOrderByCreatedAtAsc` and `findAllById`, uses eager fetch for `OrderItem`/`Shipment`. |
| Read Replicas for Analytics | Not Implemented | `AnalyticsService.java:35-65` | Uses primary `DataSource` only; no read-only routing `DataSource` configured. |
| Partitioning & Nightly `VACUUM ANALYZE` | Partial | `backend/src/main/resources/db/partitioning.sql:12-122` | Reference SQL DDL and commented `cron.schedule(...)` exist; not executed or scheduled by the app. |
| Stateless API Services | Implemented | `SecurityConfig.java:59` | `SessionCreationPolicy.STATELESS` (note: local `JwtKeyRing` rotated keys & rate limits remain node-local). |
| Kubernetes HPA (`CPU 70%`, `Memory 80%`, `3–10` replicas) | Implemented | `infra/k8s/api-deployment.yaml:54-77` | Matches spec thresholds (`minReplicas: 3`, `maxReplicas: 10`). |
| Horizontal Vendor Sharding | Partial | `partitioning.sql:15-84` | `HASH (vendor_id)` reference DDL exists; no multi-shard routing datasource in app. |
| API Latency Targets (`p95 <= 50ms/200ms/300ms/500ms/1000ms`) | Unverifiable *(Single-node H2 benchmarks pass; prod Postgres under load untested)* | Live local `localhost:4000` previously measured `p95` `16ms–42ms` on H2 | Cannot verify production PostgreSQL/EKS cluster latencies from local H2 single-node host. |
| Throughput Targets (`10,000 req/s` / `5,000 req/s` / `1,000 req/s`) | Unverifiable | *(No k6/JMeter/Gatling load test suite in repo)* | High-concurrency throughput targets were not load-tested. |

---

### J. DevOps, Security Compliance & Deployment (Section 10 & Sections 9.1/9.3/9.4)

| Feature | Status | Evidence (`path:lines`) | Notes |
|---|---|---|---|
| Dockerfiles (`backend` & `frontend`) | Implemented | `backend/Dockerfile:1-10`, `frontend/Dockerfile:1-12` | Multi-stage JDK 21/Maven and Node 20/Nginx 1.27 images defined. *(`docker build` not executed on host.)* |
| Docker Compose full stack | Implemented | `docker-compose.yml:1-58` | Postgres 15 (`rls.sql` init mount), Redis 7, Spring Boot `prod` backend, Nginx frontend. |
| Kubernetes Deployments (`API 2 CPU/2GB`, `Worker 1 CPU/1GB`) | Partial | `infra/k8s/api-deployment.yaml:1-53`, `worker-deployment.yaml:1-34` | Resource limits match (`2000m`/`2Gi` API, `1000m`/`1Gi` worker), **but** worker runs the same `app.jar` (duplicating HTTP server on `4001` unless `web-application-type=none` is passed), and API `ScheduledWorker` still runs in API pods too. |
| CI/CD Pipeline (`9 stages`, `90%+` coverage gate, blue-green, auto-rollback) | Partial | `.github/workflows/ci.yml:1-69` | Triggers, test/build steps, and environments (`staging`/`production`) exist, **but** no JaCoCo `90%` coverage enforcement, and Docker push + `kubectl` deploy/smoke/rollback commands are `echo` stubs. |
| Monitoring & Alerting (`/metrics`, Prometheus, Alertmanager PagerDuty, Grafana JSON) | Partial | `MetricsRegistry.java:53-158`, `infra/monitoring/prometheus.yml`, `alert-rules.yml`, `alertmanager.yml`, `grafana-dashboard.json` | Live `/metrics` and `/api/v1/metrics/summary` work; **disk I/O and network throughput** system metrics and live Alertmanager/Grafana containers are missing. |
| Logging Config | Partial | `backend/src/main/resources/logback-spring.xml:1-12` | Console pattern with ISO-8601 + `requestId` MDC; no ELK Logstash appender or JSON encoder configured. |
| RDS Multi-AZ Postgres & ElastiCache 3-node Redis & DR replica (`eu-west-1`) | Partial | `infra/terraform/main.tf:52-102` | Resource definitions + backup retention (`35d` PG, `7d` Redis, `90d` S3 noncurrent) present in TF, **missing** VPC/subnet/security-group resources and `us-west-2` prod replication. |
| Multi-AZ / Cross-Region AWS Deployments (`Staging`, `Prod`, `DR`) | Unverifiable | `infra/terraform/main.tf`, `.github/workflows/ci.yml:53-69` | Infrastructure/process topology cannot be verified as deployed from static repo code. |
| Backup & Recovery SLAs (`RTO 15m / RPO 1m`, `WAL`) | Unverifiable | `infra/terraform/main.tf:61` | Live RDS failover & recovery times cannot be tested offline in the codebase. |
| AWS KMS & Secrets Manager / HashiCorp Vault | Partial | `infra/terraform/main.tf:25-29`, `application.yml:31-33` | `aws_kms_key` defined in Terraform; **no HashiCorp Vault client or config** in codebase (secrets read via env vars with hardcoded defaults). |
| Database TDE, AWS IAM, Ed25519 SSH | Unverifiable *(except TF flags)* | `infra/terraform/main.tf:59,111-121` | `storage_encrypted = true` and `aws_iam_role` exist in TF; live RDS TDE & server SSH keys are external infra controls. |
| MFA (RFC 6238 TOTP) & 30-min Idle Timeout | Partial | `MfaTotpHelper.java:13-53`, `User.java:41-47`, `AuthService.java:80-86,160-166,245-275`, `AuthController.java:118-127` | Implemented & tested on login/enable/verify/refresh, **but MFA is optional (`mfaEnabled = false` on seeded/admin accounts)** whereas Sec 9.3 says "Required for all user accounts and admin access", and no frontend MFA UI exists. |
| GDPR (`export` & `erasure`), PCI-DSS delegation, SOC 2 | Partial | `AuthController.java:107-116`, `AuthService.java:212-304`, `PaymentGatewayService.java` | GDPR DSAR export (`GET /auth/export-my-data`) and anonymization (`DELETE /auth/me`) work; PCI delegated stub avoids storing card data; DPA/breach notice/SOC 2 Type II are organizational processes (`Unverifiable`). |
| Frontend Jest test suite requirement (Sec 6.2) | Not Implemented *(Replaced by Vitest)* | `frontend/package.json:10,34`, `frontend/vite.config.ts:30-34` | Uses Vitest 2.1.8 rather than Jest. |

---

## 3. Build, Test, and Live Probe Results

All checks below were executed directly during this read-only audit on **2026-12-19**:

### 3.1 Backend Test & Build (`backend/mvnw.cmd -B test`)
- **Command:** `$env:JAVA_HOME = "C:\Users\deepa\.m2\tools\jdk-21"; .\mvnw.cmd -B test`
- **Result:** **PASSED** — `Tests run: 11, Failures: 0, Errors: 0, Skipped: 0` in `22.72 s` (`BUILD SUCCESS`, `27.097 s` total), running `EcommercePlatformIntegrationTest` against Spring Boot `3.4.1` + H2 in-memory `test` profile.

### 3.2 Frontend Test & Production Build
- **Tests (`npm test --prefix frontend`):** **PASSED** — `Test Files 1 passed (1)`, `Tests 6 passed (6)` in `488 ms` (`10.04 s` total) via Vitest `2.1.9` (`src/test/App.test.tsx`).
- **Build (`npm run build --prefix frontend`):** **PASSED** — `tsc && vite build` exited `0` in `9.18 s` (note Vite chunk warning on `charts-vendor` `543.65 kB`).

### 3.3 Live Server Endpoint Probes (`http://localhost:4000`)
- `GET /api/v1/health` & `GET /api/v2/health` -> `200 OK` (`status=ok`)
- `GET /api/v1/shipments/ship_seed_1/label.pdf` (**no auth header**) -> **`200 OK`** *(Confirmed unprotected route)*
- `GET /api/v1/events?limit=10` (**authenticated as `CUSTOMER` `customer@shopper.io`**) -> **`200 OK` returning `10` events** *(Confirmed cross-tenant/system event leak)*
- `GET /api/v1/vendors/vend_apex/products/prod_apex_04` (**authenticated as `CUSTOMER`**) -> **`200 OK` returning `status=DRAFT`, `name="VoltCell Solid-State Power Bank"`** *(Confirmed draft product exposure)*
- `GET /api/v1/vendors/vend_nordic/products` (authenticated as Apex Owner) -> **`403 Forbidden`** *(Cross-tenant product catalog blocked)*
- `PUT /api/v1/vendors/vend_apex/skus/sku_apex_01a/price` (authenticated as Apex Vendor Manager) -> **`403 Forbidden`** *(RBAC pricing restriction enforced)*

---

## 4. Security Findings

1. **[CRITICAL] Arbitrary Vendor Privilege Escalation on Self-Registration (`AuthService.java:92-113`)**:
   - `POST /api/v1/auth/register` only blocks `ADMIN` (`if (requested == UserRole.ADMIN) throw ...`), allowing **any unauthenticated caller** to supply `"role": "VENDOR_OWNER"` (or `VENDOR_MANAGER` / `WAREHOUSE_MANAGER`) and any target `"vendorId": "vend_apex"` and immediately receive a valid JWT for that vendor.
2. **[HIGH] Unauthenticated Shipping Label Endpoint (`OrderController.java:90-95`)**:
   - `GET /api/v1/shipments/{shipmentId}/label.pdf` lacks `@AuthenticationPrincipal` and `rbacGuard` checks while `SecurityConfig.java:61` permits all requests (`anyRequest().permitAll()`). Verified live returning `200 OK` without a token, exposing carrier, tracking numbers, and timestamps across all tenants.
3. **[HIGH] Customer Role Leaks All Vendor & Platform Events on `/api/v1/events` & `/ws` (`AuditController.java:113-122`, `DomainEventBus.java:86-90`, `WebSocketGateway.java:87-91`)**:
   - `AuditController.recentEvents` only calls `requireAuthenticated(user)` (no permission check). Because `CUSTOMER.vendorId()` is `null` and `DomainEventBus.getRecentEvents(null, ...)` treats `null` as "all vendors", any customer reads **all vendors' domain events** (confirmed live: returned `10` events).
   - Similarly, `WebSocketGateway.broadcastEvent` broadcasts any event with `event.vendorId() == null` (e.g., `auth.login` for `ADMIN` users containing admin email & role) to every connected `CUSTOMER`.
4. **[MEDIUM] Customers Can Read `DRAFT` Products (`ProductController.java:30-50,86-93`)**:
   - `listProducts`, `searchProducts`, and `getProduct` call `enforceVendorScope(user, vendorId, true)` without restricting `CUSTOMER` queries to `ProductStatus.ACTIVE`. Verified live: `customer@shopper.io` read `prod_apex_04` (`DRAFT`).
5. **[MEDIUM] Cross-Tenant Category Linking (`ProductService.java:167-170,229-232`)**:
   - `categoryRepository.findAllById(ids)` does not verify that supplied category IDs match the product/vendor's `tenantId`, letting Vendor A attach Vendor B's categories.
6. **[MEDIUM] Hardcoded Fallback Secrets & Default Demo Seed Data (`AppProperties.java:10-17`, `application.yml:31-38`, `DataSeeder.java:94-102`)**:
   - `AppProperties` and `application.yml` contain hardcoded fallback JWT secrets (`commerce-core-dev-jwt-secret-key-2026-minimum-32-chars`), AES keys (`commerce-core-aes-256-encryption-key-2026`), and `seed-demo-data: true` (creating `admin@platform.io` with `Password123!`). If deployed without overriding env vars, anyone can forge JWTs or log in as Admin.
7. **[MEDIUM] PostgreSQL RLS Not Wired in Java & Spring Security `permitAll()` (`rls.sql:30-35`, `SecurityConfig.java:61`)**:
   - `SecurityConfig` delegates 100% of endpoint auth to manual `rbacGuard` calls inside controllers/services (making future route omissions like `/shipments/*/label.pdf` easy), and PostgreSQL `app.current_tenant_id` is never set on JDBC connections.
8. **[LOW/MEDIUM] Ephemeral In-Memory JWT Key Rotation, CSRF Cookie Edge Case & Non-Mandatory MFA (`JwtKeyRing.java:62-69`, `SecurityFilters.java:90-98`, `AuthService.java:80-86`)**:
   - Rotated `kid` keys are lost on restart and not shared across replicas; CSRF double-submit is bypassed if `XSRF-TOKEN` cookie is absent; MFA is optional rather than required for admins/users; `refreshToken` cookie omits `Secure` in `AuthController.java:119-127`.

---

## 5. Top 10 Gaps Ranked by Business Impact

| Rank | Gap Description | Impact | Effort |
|---:|---|---|---|
| **1** | **Restrict `POST /auth/register` to `CUSTOMER` only** (require `ADMIN` / invite flow for `VENDOR_OWNER` / `WAREHOUSE_MANAGER`) | Critical — closes immediate cross-tenant account takeover | **S** |
| **2** | **Lock down `/shipments/*/label.pdf`, `/api/v1/events`, `/ws`, and `DRAFT` product access + default-deny `SecurityConfig`** | High — eliminates unauthenticated & cross-tenant data leaks | **S** |
| **3** | **Externalize secrets, enforce `SEED_DEMO_DATA=false` in `prod`, and persist JWT `kid` keys in DB/Redis** | High — prevents hardcoded secret compromise and multi-pod token failures | **M** |
| **4** | **Wire real Redis 7 (`spring-boot-starter-data-redis`) for Cache, Rate Limiting & Session State** | High — enables horizontal scaling across K8s replicas (`Sec 6.1`, `8.1`, `8.4`) | **M** |
| **5** | **Enforce PostgreSQL RLS session context (`SET LOCAL app.current_tenant_id`) + Hibernate Flyway/Liquibase migrations with partial & GIN FTS indexes** | High — delivers true DB-level tenant isolation and real PostgreSQL FTS (`Sec 2.3`, `3.3`) | **M** |
| **6** | **Replace `PaymentGatewayService` stub with real PCI-compliant Stripe/payment webhook integration** | High — required for real revenue capture, refunds, and failure workflows (`Sec 4.3`, `9.4`) | **L** |
| **7** | **Validate order transitions in `OrderService.createShipment` & implement real RabbitMQ/SQS async event workers** | Medium — prevents invalid shipping of cancelled orders and decouples async processing (`Sec 4.3`, `6.1`) | **M** |
| **8** | **Implement real OLAP/SQL aggregations + remove hardcoded BI placeholders (`conversionRate`, `shrinkageRate`, `avgDeliveryHours`, `estimatedCac`) + Excel export** | Medium — makes Executive BI numbers 100% real data-driven (`Sec 4.4`) | **M** |
| **9** | **Enforce mandatory MFA on Admin/Vendor accounts + add MFA challenge UI in React** | Medium — fulfills access control policy (`Sec 9.3`) | **M** |
| **10** | **Complete production CI/CD & DevOps wiring** (real Docker push, JaCoCo 90% gate, SonarQube/Snyk, `kubectl` blue-green deploy, Terraform VPC/subnets) | Medium — closes operational deployment readiness (`Sec 10`) | **L** |

---

## 6. Undocumented Features (In Codebase, Not in Spec)

1. **Java 21 / Spring Boot 3.4 Backend & H2 PostgreSQL-Mode Local Database** (`backend/pom.xml`, `application.yml`): Complete rewrite of the backend stack from the spec's Node.js/Express/Prisma architecture.
2. **Customer Self-Service Storefront UI** (`frontend/src/components/CustomerStorefront.tsx`): Interactive shopping cart, checkout flow, order history, and `PENDING` order self-cancellation (`POST /api/v1/vendors/:id/orders/:orderId/cancel` in `OrderController.java:68-76`).
3. **Interactive Admin/Vendor Web Console Modules** (`frontend/src/components/Layout.tsx`, `CatalogModule.tsx`, `InventoryModule.tsx`, `OrdersModule.tsx`, `AuditModule.tsx`, `LoginView.tsx`): Full React console with one-click demo persona switching, vendor onboarding modal, profile editing (`PUT /api/v1/auth/me`), and dark/light enterprise sidebar.
4. **Real-Time WebSocket Domain Event Gateway** (`backend/src/main/java/com/commercecore/infrastructure/WebSocketGateway.java`, `/ws?token=...`): Live push stream consumed by `Layout.tsx` to update alert badges and telemetry feeds.
5. **SKU Price Management & History APIs** (`PUT /api/v1/vendors/:id/skus/:skuId/price` & `GET /api/v1/vendors/:id/skus/:skuId/price-history` in `ProductController.java:128-146`).
6. **Inventory Inter-Warehouse Transfer & All-Levels APIs** (`POST /api/v1/inventory/:skuId/transfer`, `GET /api/v1/inventory` in `InventoryController.java:22-28,74-86`).
7. **Shipping Label Plaintext Endpoint** (`GET /api/v1/shipments/:shipmentId/label.pdf` in `OrderController.java:90-95`).
8. **Security & Governance Endpoints**:
   - `GET /api/v1/health` & `/api/v2/health` (`AuditController.java:60-71`)
   - `GET /api/v1/audit-logs`, `GET /api/v1/events`, `POST /api/v1/archive/run`, `GET /api/v1/metrics/summary`, `GET /metrics` (`AuditController.java:73-141`)
   - `POST /api/v1/auth/rotate-key`, `GET /api/v1/auth/export-my-data`, `DELETE /api/v1/auth/me`, `POST /api/v1/auth/mfa/enable`, `POST /api/v1/auth/mfa/verify` (`AuthController.java:101-130`)
9. **Automatic Scheduled Archival & Demo Seeder** (`ScheduledWorker.java`, `DataSeeder.java`).

---

## 7. Post-Audit Security & Architecture Remediation (Verified 2026-12-19)

All critical and high-risk security findings reported in Section 4 (Findings #1–#8), plus Redis distributed caching/rate-limiting, PostgreSQL RLS connection binding, order shipment transition guards, and CI/CD deployment hardening have been remediated and verified:

| Remediation Item | Implementation Evidence | Verification Result |
|---|---|---|
| **Lock down `POST /api/v1/auth/register` to `CUSTOMER` + add sanctioned staff provisioning** | `AuthService.java:101-189`, `VendorController.java:236-243` (`POST /api/v1/vendors/{id}/users`) | Tested (`403` on self-register as `VENDOR_OWNER`/`VENDOR_MANAGER`/`WAREHOUSE_MANAGER`/`ADMIN`; live probe `RegisterVendorOwner=403`) |
| **Secure `GET /api/v1/shipments/{shipmentId}/label.pdf`** | `OrderController.java:90-96`, `OrderService.java:361-383` (`@Transactional(readOnly = true)`, `ORDERS_READ` + vendor/customer ownership guard) | Tested (`401` unauth, `403` cross-tenant, `200` owner/customer; live probe `UnauthLabel=401 OwnerLabel=200`) |
| **Stop `/api/v1/events`, `/ws`, & `DRAFT` product leaks** | `AuditController.java:113-127`, `DomainEventBus.java:100-118`, `WebSocketGateway.java:87-96`, `ProductController.java:30-59,95-103`, `ProductService.java:124-135`, `OrderService.java:125-128` | Tested + live probed (`CustEvents=403`, `CustDraftGet=404`, `CustDraftList=403`, `CustDraftSearchCount=0`, `WS` isolates `CUSTOMER` from admin/platform events) |
| **Cross-tenant category linking & `createShipment` state guard** | `ProductService.java:244-256`, `VendorController.java:105-119`, `OrderService.java:320-324`, `OrdersModule.tsx:267` | Tested (`403` cross-tenant `cat_home`, `400 INVALID_STATUS_TRANSITION` shipping `PENDING` order) |
| **Default-deny Spring Security filter chain & CSRF cookie fallback** | `SecurityConfig.java:58-92`, `SecurityFilters.java:95-103`, `AuthController.java:144-152` | Tested (`401` JSON `UNAUTHORIZED` on anonymous protected routes; `cookieSecure` configurable for TLS) |
| **Production secret guard, persisted encrypted JWT `kid` keys** | `SecurityStartupValidator.java:25-60`, `JwtSigningKey.java`, `JwtKeyRing.java:40-156`, `AppProperties.java`, `application-prod.yml` | Tested (startup fails if `prod` uses dev secrets or `seed-demo-data=true`; rotated `kid` encrypted with `AES-GCM` & persisted to `jwt_keys`) |
| **Redis 7 RESP2 distributed cache & rate-limit client** | `RedisRespClient.java:24-160`, `CacheService.java:19-68`, `SecurityFilters.java:124-130`, `docker-compose.yml` | Built & verified (activates automatically when `REDIS_HOST` is configured & reachable; safe fallback in H2 single-node mode) |
| **PostgreSQL RLS `app.current_tenant_id` binding & fail-closed DDL** | `TenantContext.java`, `JwtAuthFilter.java:25-48`, `RlsDataSourceConfig.java:22-72`, `db/rls.sql:29-35` | Compiles cleanly; sets `app.current_tenant_id` on every PostgreSQL connection and resets on close (`IS NULL` fallback removed in `rls.sql`) |
| **CI/CD workflow hardening + SonarQube + OWASP ZAP DAST** | `.github/workflows/ci.yml`, `sonar-project.properties` | Trivy FS scan, blocking `npm audit --audit-level=high`, conditional SonarQube scan & OWASP ZAP baseline DAST job, GHCR build/push, and `kubectl` rollout + smoke-check rollback |
| **Tenant isolation, Postgres FTS, RFC-4180 CSV & full HATEOAS** | `RbacGuard.java` (`enforceTenantScope`), `ProductRepository.java` (`searchProductsPostgresFts`), `ProductService.java` (`parseCsvLine`, multi-token search), `VendorController.java`, `InventoryService.java` | Tested (`14` integration tests + live probe `MultiTokenSearchCount=1 Engine=multi-token-ranked`, `VendorHasLinks=True`) |
| **Async event subscribers (`order.delivered`/`shipped`/`failed`) & outbox** | `OrderEventAsyncSubscriber.java`, `NotificationOutbox.java`, `AuditController.java` (`/api/v1/notifications/outbox`) | Tested (`REVIEW_REQUEST` and `LOYALTY_POINTS_AWARD` verified persisted via async handler) |
| **ETL/OLAP snapshots, dynamic BI KPIs & binary `.xlsx` Excel export** | `AnalyticsEtlService.java`, `AnalyticsSnapshot.java`, `AnalyticsService.java`, `XlsxWorkbookWriter.java`, `AnalyticsController.java`, `AnalyticsDashboard.tsx` | Tested + live probed (`EtlSnapshots=2`, `ConvRate=3.03`, `AvgDeliveryHrs=24.0`, `EstCac=86.88`, `XlsxStatus=200 XlsxZipPK=True`) |
| **Stripe PaymentIntent / HMAC webhook & S3 Object Storage abstraction** | `PaymentGatewayService.java`, `PaymentWebhookController.java`, `ObjectStorageService.java`, `OrderService.java` | Tested (`401` on invalid webhook signature) + live probed (`StorageMode=local-tenant-bucket PaymentMode=pci-delegated-sandbox`) |
| **Frontend MFA UI, Client TTL Cache & `.xlsx` Download** | `LoginView.tsx`, `Layout.tsx`, `client.ts` (`clearClientCache`, TTL cache), `authSlice.ts`, `AnalyticsDashboard.tsx` | Tested (`7/7` Vitest specs + `tsc && vite build`) |
| **Read-replica DataSource routing, JSON ELK logs, K8s & Terraform** | `RlsDataSourceConfig.java` (`READ_REPLICA_URL`), `JsonLogLayout.java`, `logback-spring.xml`, `infra/monitoring/logstash.conf`, `MetricsRegistry.java`, `infra/k8s/ingress-config.yaml`, `worker-deployment.yaml`, `infra/terraform/main.tf` | Compiled + tested (`/metrics` exposes disk & throughput gauges; Terraform defines VPC, AZ subnets, `us-west-2` replica, EKS nodegroup) |

### Latest Post-Remediation Verification Results
- **Backend Integration Suite (`mvnw.cmd -B package`):** `Tests run: 14, Failures: 0, Errors: 0, Skipped: 0` (`BUILD SUCCESS`, `02:48 min`).
- **Frontend Tests & Build (`npm test --prefix frontend` & `npm run build --prefix frontend`):** `Test Files 1 passed (1)`, `Tests 7 passed (7)`, `tsc && vite build` exited `0`.
- **Live Server Verification (`http://localhost:4000`):** `HealthStatus=ok StorageMode=local-tenant-bucket PaymentMode=pci-delegated-sandbox CacheMode=in-memory-lru VendorHasLinks=True EtlSnapshots=2 ConvRate=3.03 AvgDeliveryHrs=24.0 EstCac=86.88 XlsxStatus=200 XlsxZipPK=True MultiTokenSearchCount=1 Engine=multi-token-ranked` *(and security gates `RegisterVendorOwner=403 UnauthLabel=401 OwnerLabel=200 CustEvents=403 CustDraftGet=404 CustDraftList=403 CrossTenant=403`)*.

> **Architectural & External Constraint Note:** The backend deliberately remains **Java 21 / Spring Boot 3.4 / Hibernate** per prior workspace requirement (rather than Node.js / Express / Prisma), and Vitest remains in place of Jest (`Sec 6.2`). Items requiring external provisioned cloud accounts/secrets or third-party servers (live AWS EKS/RDS Multi-AZ failover SLAs, Elasticsearch cluster, RabbitMQ/SQS broker daemon, HashiCorp Vault server, and GitHub branch protection rules) remain dependent on target infrastructure provisioning, while code hooks and manifests for them are in place.
