# MULTI-VENDOR E-COMMERCE & INVENTORY MANAGEMENT PLATFORM

## Technical Architecture & Implementation Documentation (Java 21 / Spring Boot 3 Architecture)
### Executive Summary for Chief Technology Officer

---

## TABLE OF CONTENTS

1. Executive Summary
2. System Architecture Overview
3. Domain Model & Data Architecture
4. Core Functional Modules
5. Secure API Architecture
6. Technical Stack & Infrastructure
7. Implementation Patterns
8. Performance & Scalability
9. Security Considerations
10. Deployment Architecture
11. Deviations from Original Spec & Remaining Target-State Gaps

---

## 1. EXECUTIVE SUMMARY

This document provides technical architecture and implementation documentation for the Multi-Vendor E-Commerce & Inventory Management Platform (`commercecore`), aligned strictly to what is built in the repository on **Java 21 (LTS)**, **Spring Boot 3.4.1**, **Spring Data JPA / Hibernate 6.6.4**, and **React 18 / TypeScript / Vite 6**. The platform enables multiple vendors to manage product catalogs, track inventory across warehouses, process orders with state-transition validation, and inspect business intelligence dashboards.

### Key Platform Objectives

- Support concurrent vendor tenants with isolated, secure data models (`tenant_id` scoping + PostgreSQL RLS bindings)
- Enable real-time inventory synchronization and inter-warehouse transfers across multiple warehouse locations
- Process orders with validated state transitions, inventory reservations, and asynchronous outbox processing
- Provide actionable business intelligence through reporting dashboards, daily ETL rollups, CSV, and Excel (`.xlsx`) exports
- Enforce API security, PII encryption (`AES-256-GCM`), RBAC authorization, and compliance audit logging
- Maintain **99.9% uptime** target with stateless container scaling and Kubernetes HPA (**Target SLA**)

### Core Capabilities

- Hybrid multi-tenant architecture with `tenant_id` isolation, `RbacGuard` scoping, and PostgreSQL RLS session binding
- Versioned RESTful APIs (`/api/v1/`, `/api/v2/`) with RBAC (`ADMIN`, `VENDOR_OWNER`, `VENDOR_MANAGER`, `WAREHOUSE_MANAGER`, `CUSTOMER`)
- Keyset cursor-based pagination, multi-token search, and PostgreSQL native `to_tsvector` full-text search
- Real-time warehouse inventory tracking with automated stock state calculation and expiry/low-stock alerts
- Event-driven order pipeline with transactional inventory allocation, compensation rollbacks, and async outbox subscribers
- 6-module analytics dashboard with live calculations, daily OLAP snapshots (`analytics_daily_snapshots`), CSV, and `.xlsx` exports
- Pluggable payment gateway adapter supporting Stripe PaymentIntents REST/HMAC webhooks and sandbox delegation
- Immutable `audit_logs` trail, Prometheus `/metrics` telemetry, and structured JSON logging

---

## 2. SYSTEM ARCHITECTURE OVERVIEW

### 2.1 High-Level Architecture

The platform is structured as a modular, domain-oriented Spring Boot 3 monolith (`backend/`) paired with a React 18 SPA (`frontend/`) and WebSocket `/ws` gateway, cleanly separated into layers so services can be extracted or scaled independently.

### 2.2 Layered Architecture Pattern

| Layer | Implemented Components (Repo Evidence) | Responsibility |
|---|---|---|
| Presentation Layer | React 18 SPA (`frontend/src/components/*`), Nginx reverse proxy (`frontend/nginx.conf`), WebSocket `/ws` (`WebSocketGateway.java`) | Vendor/Admin console, Customer storefront, live event badges, 6-tab BI charts |
| API Gateway / Filter Layer | `SecurityConfig.java`, `SecurityFilters.java`, `JwtAuthFilter.java`, Nginx proxy | JWT auth, sliding-window rate limiting, double-submit CSRF, OWASP headers, CORS |
| Business Logic Layer | `@Service` beans (`AuthService`, `ProductService`, `InventoryService`, `OrderService`, `AnalyticsService`, `AnalyticsEtlService`, `DataArchivalService`, `RbacGuard`) | Business validations, `@Transactional` orchestration, RBAC & tenant guards |
| Data Access Layer | 17 Spring Data JPA `@Repository` interfaces (`backend/src/main/java/com/commercecore/repository/*.java`) | Hibernate 6.6.4 ORM queries, keyset cursor queries, batch lookups |
| Infrastructure Layer | `CacheService`, `RedisCacheClient` (`StringRedisTemplate`), `DomainEventBus`, `AmqpMessagingConfig`, `OrderEventAsyncSubscriber`, `ObjectStorageService` (`S3Client`), `MetricsRegistry`, `JsonLogLayout` | Spring Data Redis / in-memory cache, Spring AMQP / async outbox events, AWS SDK S3 / local storage, metrics, JSON logs |
| Persistence Layer | H2 (PG mode local), PostgreSQL 15 (`application-prod.yml`, `docker-compose.yml`), Redis 7 (`Spring Data Redis`), RabbitMQ (`Spring AMQP`), AWS S3 / local tenant directories | ACID storage, indexing, tenant isolation |

### 2.3 Multi-Tenant Architecture

Implemented across application, security, storage, and PostgreSQL schema layers:

- Shared relational schema carrying `tenant_id` across tenant entities (`Vendor`, `Product`, `Sku`, `PriceHistory`, `Warehouse`, `InventoryLevel`, `StockMovement`, `Order`, `Shipment`, `Category`, `NotificationOutbox`, `AnalyticsSnapshot`, `AuditLog`)
- Application-layer enforcement via `RbacGuard.enforceVendorScope` and `RbacGuard.enforceTenantScope` (`RbacGuard.java`) plus cross-tenant category checks (`ProductService.resolveTenantCategories`)
- JDBC PostgreSQL Row-Level Security (RLS) session binding: `JwtAuthFilter` sets `TenantContext`, and `RlsDataSourceConfig` executes `SELECT set_config('app.current_tenant_id', ?, false)` on every acquired PostgreSQL connection (pairing with fail-closed policies in `backend/src/main/resources/db/rls.sql`)
- Independent storage namespaces per tenant under `./data/object-storage/{tenantId}/` in `ObjectStorageService.java` (formatting `s3://{S3_BUCKET}/{tenantId}/...` paths when `S3_BUCKET` is configured)

---

## 3. DOMAIN MODEL & DATA ARCHITECTURE

### 3.1 Core Entity Relationships

| Entity (`com.commercecore.domain.*`) | Description | Key Relationships |
|---|---|---|
| `Vendor` | Business entity with independent catalog & tenant | `vendor_id` FK from `Product`, `Sku`, `Order`, `Warehouse`, `InventoryLevel` |
| `Product` | Product catalog item (`DRAFT`/`ACTIVE`/`ARCHIVED`, soft delete) | `1:Many` with `Sku` (via `Sku.productId`), `Many:Many` with `Category` (`product_categories`) |
| `Sku` | Specific product variant with pricing & cost | `1:Many` with `InventoryLevel` across warehouses, `1:Many` with `PriceHistory` |
| `InventoryLevel` | Stock quantity per `(sku_id, warehouse_id)` | Unique `uk_inv_sku_wh`; `Many:1` semantics to `Sku` and `Warehouse` |
| `Order` | Customer purchase order (`9` statuses) | Bidirectional `@OneToMany` `items` (`OrderItem`) & `shipments` (`Shipment`) |
| `OrderItem` | Line item inside an order | `@ManyToOne` `Order`, references `sku_id` |
| `Warehouse` | Vendor inventory fulfillment location | Unique `uk_wh_vendor_code (vendor_id, code)` |
| `Category` | Hierarchical taxonomy via `parent_id` | `Many:Many` with `Product` via `product_categories` |
| Additional Entities *(Built)* | `User`, `RefreshToken`, `JwtSigningKey`, `StockMovement`, `Shipment`, `NotificationOutbox`, `AnalyticsSnapshot`, `AuditLog`, `ArchivedRecord` | Auth, persisted `kid` keys, stock movements, shipments, async outbox, ETL snapshots, audit & archival |

### 3.2 Database Schema Design

| Table Name | Partitioning Status (Repo) | Verified JPA Indexes (`domain/*.java` & `db/rls.sql`) | Archive Policy (`DataArchivalService.java`) |
|---|---|---|---|
| `vendors` | None (`public.vendors`) | `id` (PK), `idx_vendors_uuid` (`uuid` unique) | Never archived |
| `products` | Reference PG DDL `partitioned_analytics.products_part` HASH(`vendor_id`); live JPA unpartitioned | `idx_products_tenant_status_created`, `idx_products_vendor_id`, `idx_products_sku`; `idx_products_fts` (PG GIN) & `idx_products_active_draft_partial` in `db/rls.sql` | Archived into `archived_records` after 2 years (`730d`) inactive/archived |
| `inventory_levels` | Reference PG DDL `inventory_levels_part` HASH(`warehouse_id, vendor_id`); live JPA unpartitioned | `uk_inv_sku_wh`, `idx_inv_sku_id`, `idx_inv_warehouse_id`, `idx_inv_vendor_id`, `idx_inv_quantity` | Never archived |
| `orders` | Reference PG DDL `orders_part` RANGE(`created_at`); live JPA unpartitioned | `order_number` (unique), `idx_orders_tenant_status_created`, `idx_orders_vendor_id`; `idx_orders_open_partial` in `db/rls.sql` | Completed (`DELIVERED`, `CANCELLED`, `RETURNED`) archived after 3 years (`1095d`) |
| `order_items` | Reference PG DDL `order_items_part` HASH(`order_id`); live JPA unpartitioned | `idx_order_items_order_id`, `idx_order_items_sku_id` | Archived with parent orders after 3 years |
| `audit_logs` | Reference PG DDL `audit_logs_part` monthly RANGE(`created_at`); live JPA unpartitioned | `idx_audit_entity (entity_type, entity_id)`, `idx_audit_created_at`, `idx_audit_tenant_vendor` | Archived after 7 years (`2555d`) |

### 3.3 Indexing Strategy & Migrations

- **Composite indexes** on `(tenant_id, status, created_at)` defined in `Product.java`, `Order.java`, and `db/rls.sql`
- **Full-text search GIN index** (`idx_products_fts` via `to_tsvector('english', ...)`) defined in `backend/src/main/resources/db/rls.sql`
- **Partial indexes** (`idx_products_active_draft_partial`, `idx_orders_open_partial`) defined in `backend/src/main/resources/db/rls.sql`
- **Foreign-key / lookup indexes** created automatically by Hibernate JPA annotations on all core entities
- **Schema Migration Tooling**: Currently uses Hibernate `ddl-auto: update` (local `application.yml`) / `ddl-auto: validate` (`application-prod.yml`) plus manual SQL initialization scripts (`db/rls.sql`, `db/partitioning.sql`). **Flyway / Liquibase**: *Planned / Target state* (not present in `backend/pom.xml`).

---

## 4. CORE FUNCTIONAL MODULES

## 4.1 PRODUCT CATALOG MANAGEMENT

### 4.1.1 Overview

Implemented in `ProductController.java` and `ProductService.java`, enabling vendors to manage catalogs, SKUs, per-variant pricing, nested categories, RFC-4180 CSV bulk import/export, and validated status lifecycles.

### 4.1.2 Key Features

- **Product Creation & Attributes**: JSON attributes metadata, status validation, auto-created default `Sku`, XSS sanitization (`SecurityFilters.sanitizeHtml`)
- **SKU & Variant Management**: Multi-SKU variants per product (`POST /products/:productId/skus`) with `variantAttributes`, `price`, `costPrice`
- **Pricing Control & History**: `PUT /skus/:skuId/price` restricted to `PRODUCTS_PRICE_WRITE` (`ADMIN`, `VENDOR_OWNER`), writing immutable `PriceHistory` rows
- **Category Hierarchy**: `GET /api/v1/categories` & `POST /api/v1/categories` with parent/child nesting and cross-tenant parent validation
- **Bulk Operations**: RFC-4180 quoted CSV parsing (`ProductService.parseCsvLine`) for import (`POST /products/import`) and export (`GET /products/export`)
- **Version Control**: `Product.version` incremented on every update plus `audit_logs` trail
- **Status Workflow**: `DRAFT -> ACTIVE -> ARCHIVED` (and `DRAFT` reactivation) enforced via `ALLOWED_STATUS_TRANSITIONS`; `CUSTOMER` queries locked to `ACTIVE` only

### 4.1.3 API Endpoints (`/api/v1` and `/api/v2`)

| Method | Endpoint | Controller Handler (`ProductController` / `VendorController`) |
|---|---|---|
| POST | `/api/v1/vendors/{id}/products` | `ProductController.createProduct` |
| GET | `/api/v1/vendors/{id}/products` | `ProductController.listProducts` (cursor-paginated) |
| GET | `/api/v1/vendors/{id}/products/{productId}` | `ProductController.getProduct` |
| PUT | `/api/v1/vendors/{id}/products/{productId}` | `ProductController.updateProduct` |
| DELETE | `/api/v1/vendors/{id}/products/{productId}` | `ProductController.deleteProduct` (soft delete) |
| POST | `/api/v1/vendors/{id}/products/{productId}/skus` | `ProductController.addSku` |
| PUT | `/api/v1/vendors/{id}/skus/{skuId}/price` | `ProductController.updateSkuPrice` *(extension)* |
| GET | `/api/v1/vendors/{id}/skus/{skuId}/price-history` | `ProductController.getPriceHistory` *(extension)* |
| POST | `/api/v1/vendors/{id}/products/import` | `ProductController.importCsv` |
| GET | `/api/v1/vendors/{id}/products/export` | `ProductController.exportCsv` |
| GET | `/api/v1/vendors/{id}/products/search` | `ProductController.searchProducts` (PG `to_tsvector` / multi-token SQL) |
| GET / POST | `/api/v1/categories` | `VendorController.listCategories` / `createCategory` |

### 4.1.4 Pagination Implementation

Keyset cursor pagination implemented via `ProductService.listProducts` and `ProductRepository.findFirstPage` / `findAfterCursor` using Base64-encoded JSON `{ id, created_at }` cursors (supporting both ISO-8601 timestamps and `yyyy-MM-dd` dates). Response format: `{ data: [...], hasMore: true, nextCursor: "..." }`.

---

## 4.2 INVENTORY TRACKING SYSTEM

### 4.2.1 Overview

Implemented in `InventoryController.java` and `InventoryService.java`, managing multi-warehouse stock levels, reorder points, expiry dates, atomic transfers, reservations, and alerts.

### 4.2.2 Inventory States & Transitions (`Enums.InventoryState`)

| State | Description | Implementation Logic (`InventoryService.recomputeState`) |
|---|---|---|
| `IN_STOCK` | Available quantity > reorder point | Default healthy state; transitions on adjust/reserve/fulfill |
| `LOW_STOCK` | `0 < available <= reorderPoint` | Automatic transition when available drops to/below threshold |
| `OUT_OF_STOCK` | `available <= 0` and no active reservation hold | Restocks back to `LOW_STOCK` or `IN_STOCK` |
| `DISCONTINUED` | Terminal SKU state at location | Rejects `adjust` and `reserve` operations |
| `RESERVED` | `available <= 0` while `reservedQuantity > 0` | Automatically held for orders; returns to `IN_STOCK`/`LOW_STOCK` on release |

### 4.2.3 Stock Movement Tracking (`StockMovement`)

Every stock change atomically persists an immutable `StockMovement` row with `tenantId`, `vendorId`, `skuId`, `warehouseId`, `targetWarehouseId`, `quantity`, `previousQty`, `newQty`, `reason`, `referenceId`, and `initiatedBy`:
- `INBOUND`, `OUTBOUND`, `TRANSFER`, `RESERVED`, `RELEASE`, `ADJUSTMENT` (`Enums.MovementType`)

### 4.2.4 Inventory & Warehouse APIs (`/api/v1` and `/api/v2`)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/inventory` | Filter levels across vendor/warehouse/state |
| GET | `/api/v1/inventory/{skuId}/levels` | Real-time stock levels per warehouse |
| POST | `/api/v1/inventory/{skuId}/adjust` | Manual adjustment with warehouse scope check |
| POST | `/api/v1/inventory/{skuId}/reserve` | Reserve stock with non-negative availability guard |
| POST | `/api/v1/inventory/{skuId}/transfer` | Atomic inter-warehouse transfer (`@Transactional`) |
| GET | `/api/v1/inventory/movements/{skuId}` | Stock movement audit history |
| GET | `/api/v1/inventory/alerts` | `LOW_STOCK`, `OUT_OF_STOCK`, `EXPIRING_SOON` (30d), and `EXPIRED` alerts |
| GET / POST | `/api/v1/vendors/{id}/warehouses` | List & create vendor warehouses (`WAREHOUSE_EXISTS` guard) |

---

## 4.3 ORDER PROCESSING PIPELINE

### 4.3.1 Overview

Implemented in `OrderController.java` and `OrderService.java` with `@Transactional` orchestration across `InventoryService`, `PaymentGatewayService`, `AesGcmEncryption`, `ObjectStorageService`, and `DomainEventBus`.

### 4.3.2 Order Status Workflow (`Enums.OrderStatus` & `OrderService.ORDER_TRANSITIONS`)

| Status | Business Logic Implemented | Valid Transitions |
|---|---|---|
| `PENDING` | Order created, `PaymentGatewayService.authorize`, inventory reserved | `CONFIRMED`, `CANCELLED`, `FAILED` |
| `CONFIRMED` | Inventory reserved & order acknowledged | `PROCESSING`, `CANCELLED`, `FAILED` |
| `PROCESSING` | Calls `inventoryService.fulfillReservation` (physical stock & reserved deduction) | `READY_TO_SHIP`, `FAILED` |
| `READY_TO_SHIP` | Ready for carrier pickup & `createShipment` | `SHIPPED`, `CANCELLED` |
| `SHIPPED` | `Shipment` created, label persisted via `ObjectStorageService` | `DELIVERED`, `FAILED` |
| `DELIVERED` | Captures payment (`SETTLED`), triggers async `REVIEW_REQUEST` & `LOYALTY_POINTS_AWARD` | `RETURNED` |
| `CANCELLED` | Releases reserved inventory & issues `REFUNDED` | Terminal |
| `FAILED` | Releases reserved inventory & notifies via async `ORDER_REMEDIATION_ALERT` | `PENDING`, `CONFIRMED` (Retry) |
| `RETURNED` | Terminal post-delivery return | Terminal |

### 4.3.3 Event-Driven Order Architecture (`DomainEventBus` + `OrderEventAsyncSubscriber`)

- **Domain Events Emitted**: `order.created`, `order.confirmed`, `order.processing`, `order.ready_to_ship`, `order.shipped`, `order.delivered`, `order.cancelled`, `order.failed`, `order.returned`, and `order.compensation_rollback`
- **Asynchronous Production Handlers**: `OrderEventAsyncSubscriber` subscribes via `DomainEventBus.subscribeAsync(...)` (`CompletableFuture.runAsync`) and writes persisted dispatches (`REVIEW_REQUEST`, `LOYALTY_POINTS_AWARD`, `SHIPMENT_TRACKING_NOTIFICATION`, `ORDER_REMEDIATION_ALERT`) into `notification_outbox` (`GET /api/v1/notifications/outbox`)
- **External Message Broker**: **RabbitMQ / AWS SQS runtime client**: *Planned / Target state* (`aws_sqs_queue` declared in `infra/terraform/main.tf`)

### 4.3.4 Order APIs (`/api/v1` and `/api/v2`)

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/vendors/{id}/orders` | Create order (ACTIVE products only, reserve stock, AES-GCM shipping PII) |
| GET | `/api/v1/vendors/{id}/orders` | List orders (vendor-scoped or customer's own orders) |
| GET | `/api/v1/vendors/{id}/orders/{orderId}` | Get order details |
| PUT | `/api/v1/vendors/{id}/orders/{orderId}/status` | Validated workflow transition |
| POST | `/api/v1/vendors/{id}/orders/{orderId}/cancel` | Customer self-cancel on `PENDING` orders |
| POST | `/api/v1/vendors/{id}/orders/{orderId}/shipment` | Create shipment (requires `READY_TO_SHIP`), emit `order.shipped` |
| GET | `/api/v1/shipments/{shipmentId}/label.pdf` | Authenticated, tenant/customer-scoped shipping label download |
| GET | `/api/v1/vendors/{id}/orders/analytics` | Vendor order KPI summary |
| POST | `/api/v1/payments/webhook` | Stripe HMAC-SHA256 webhook reconciliation (`PaymentWebhookController`) |

---

## 4.4 REPORTING & ANALYTICS DASHBOARDS

### 4.4.1 Overview

Implemented in `AnalyticsController.java`, `AnalyticsService.java`, `AnalyticsEtlService.java`, `XlsxWorkbookWriter.java`, and `frontend/src/components/AnalyticsDashboard.tsx`.

### 4.4.2 Key Dashboard Modules

| Dashboard | Live Computed Metrics (`AnalyticsService`) | Data Freshness / Caching | Audience |
|---|---|---|---|
| Sales Overview | `totalRevenue`, `totalOrders`, `averageOrderValue`, dynamically computed `conversionRate`, `fulfillmentRate`, daily series, `etlSnapshotsCount` | `30 min` cache + event invalidation | Vendor, Admin |
| Inventory Health | `totalOnHand`, `reservedUnits`, `lowStockSkus`, `outOfStockSkus`, `expiringSoonCount`, `turnoverRate`, dynamic `shrinkageRate` (from negative `ADJUSTMENT` movements) | Live OLTP query + ETL rollup | Vendor, Warehouse Manager |
| Order Performance | `fulfillmentRate`, `returnRate`, `cancellationRate`, `failureCount`, dynamic `avgDeliveryHours` (from `Shipment.shippedAt`/`deliveredAt`) | Live OLTP query | Operations, Management |
| Product Analytics | `topSellers` (`unitsSold`, `revenue`, `margin`, `marginPercent`) and zero-sales `deadStock` SKUs | Live aggregation | Merchant, Finance |
| Customer Insights | `uniqueCustomers`, `repeatCustomers`, `retentionRate`, `averageLtv`, dynamic `estimatedCac` (8% marketing spend ratio) | Live aggregation | Marketing, Management |
| Financial Reports | `grossRevenue`, `cogs`, `grossProfit`, `grossMarginPct`, 30-day `1.12x` revenue/profit forecast | Live aggregation | Finance, Executive |

### 4.4.3 Reporting Data Pipeline (ETL)

Implemented cleanly within Spring Boot via `AnalyticsEtlService.runEtlAggregationPass()`:
1. **Extract**: Reads operational `Vendor`, `Order`, `OrderItem`, `Sku`, and `InventoryLevel` tables inside `@Transactional` (and routes `@Transactional(readOnly = true)` reads to `READ_REPLICA_URL` when configured via `RlsDataSourceConfig`).
2. **Transform**: Aggregates daily orders, fulfilled counts, revenue, COGS, and stock on-hand per vendor.
3. **Load**: Upserts daily rollup rows into `analytics_daily_snapshots` (`AnalyticsSnapshot`) during seed, periodic `ScheduledWorker` maintenance, or `POST /api/v1/analytics/etl/run`. **Dedicated separate OLAP cluster (ClickHouse/Redshift/Snowflake)**: *Target state*.
4. **Serve**: Exposed over REST endpoints, binary Excel/CSV downloads, and `/ws` WebSocket updates.

### 4.4.4 Reporting APIs (`/api/v1` and `/api/v2`)

| Method | Endpoint | Returns |
|---|---|---|
| GET | `/api/v1/analytics/dashboard/sales` | Revenue KPIs, time-series, ETL snapshot count |
| GET | `/api/v1/analytics/inventory/health` | Stock health, turnover, dynamic shrinkage |
| GET | `/api/v1/analytics/inventory/turnover` | SKU-level stock rotation |
| GET | `/api/v1/analytics/orders/performance` | Fulfillment & delivery latency metrics |
| GET | `/api/v1/analytics/products/top-sellers` | Top-performing SKUs & margins |
| GET | `/api/v1/analytics/products/analytics` | Top sellers + dead stock inventory |
| GET | `/api/v1/analytics/customers/insights` | Retention, LTV, and acquisition metrics |
| GET | `/api/v1/analytics/financial/reports` | Revenue, COGS, profit, 30-day forecast |
| GET | `/api/v1/analytics/custom-report` | Composite executive report |
| GET | `/api/v1/analytics/export/{reportId}` | CSV (`text/csv`) or binary OOXML Excel (`?format=xlsx`) |
| POST | `/api/v1/analytics/etl/run` | Trigger on-demand ETL snapshot refresh |

---

## 5. SECURE API ARCHITECTURE

### 5.1 API Design Principles

- Resource-oriented RESTful controllers under `@RequestMapping({"/api/v1...", "/api/v2..."})`
- Consistent `{ error: { code, message, requestId, details } }` error envelopes via `GlobalExceptionHandler`
- HATEOAS `_links` returned on Product, Order, Vendor, Warehouse, Category, and Inventory DTOs

### 5.2 Authentication & Authorization (`Spring Security` + `JJWT` + `RbacGuard`)

#### 5.2.1 Authentication Strategy

- **Filter Chain (`SecurityConfig.securityFilterChain`)**: Default-deny (`authorizeHttpRequests(auth -> auth.anyRequest().authenticated())`), stateless sessions (`SessionCreationPolicy.STATELESS`), JSON `401` entry point, permitting only `/api/v*/health`, `/metrics`, `/actuator/*`, `/api/v*/auth/{login,register,refresh,logout,csrf-token}`, `/api/v*/payments/webhook`, `/ws`, and `/error`.
- **JWT Filter (`JwtAuthFilter`)**: Parses `Authorization: Bearer ...`, verifies `HS256` signature via `JwtKeyRing`, populates `SecurityContextHolder` (`ROLE_{role}`) and `TenantContext` (`try { ... } finally { TenantContext.clear(); SecurityContextHolder.clearContext(); }`).
- **Access Token**: Short-lived (`app.access-ttl-seconds: 900` = 15 min), signed via `io.jsonwebtoken:jjwt` `0.12.6` with `kid` header and claims `{ sub, email, name, tenant_id, vendor_id, role, roles, permissions, assignedWarehouseIds, iat, exp }`.
- **Rotating Signing Keys (`JwtKeyRing` & `JwtSigningKey`)**: Keys encrypted with `AES-256-GCM` (`AesGcmEncryption`) and persisted in PostgreSQL/H2 table `jwt_keys`; `POST /api/v1/auth/rotate-key` promotes a new key and unknown `kid` verification triggers DB reload across pods.
- **Refresh Token Rotation & Reuse Detection**: 7-day tokens stored SHA-256 hashed in `refresh_tokens` + `HttpOnly`, `SameSite=Lax` cookie (`Secure` enabled when `COOKIE_SECURE=true`); replaying a revoked token invalidates the entire `familyId`.
- **Idle Timeout & MFA**: 30-minute refresh inactivity check (`app.session-idle-timeout-minutes: 30`); optional per-user RFC 6238 TOTP MFA (`MfaTotpHelper.java`, `/api/v1/auth/mfa/enable`, `/api/v1/auth/mfa/verify`).

#### 5.2.2 Authorization Model (`RbacGuard.ROLE_PERMISSIONS`)

| Role (`Enums.UserRole`) | Permissions | Enforced Scope |
|---|---|---|
| `ADMIN` | `*` (All catalog, inventory, orders, shipments, analytics, vendor management, audit, system) | Platform-wide |
| `VENDOR_OWNER` | `products:read/write/price_write`, `inventory:read/write`, `orders:read/manage/create`, `shipments:create`, `analytics:read`, `audit:read` | Own `vendor_id` & `tenant_id`; can provision manager/warehouse staff via `POST /vendors/{id}/users` |
| `VENDOR_MANAGER` | `products:read`, `inventory:read`, `orders:read/manage/create`, `shipments:create`, `analytics:read` | Own `vendor_id`; blocked (`403`) on SKU pricing & catalog writes |
| `WAREHOUSE_MANAGER` | `products:read`, `inventory:read/write`, `orders:read`, `shipments:create`, `analytics:read` | Assigned `assignedWarehouseIds` only (`RbacGuard.enforceWarehouseScope`) |
| `CUSTOMER` | `products:read`, `orders:read`, `orders:create` | Public `ACTIVE` catalog only; own `customerId` orders/labels only; self-registration locked strictly to `CUSTOMER` |

### 5.3 API Security Controls (`SecurityFilters.java`)

- **TLS 1.3**: Configured in `application-prod.yml` (`server.ssl.enabled-protocols: TLSv1.3`) and `infra/k8s/ingress-config.yaml` (`nginx.ingress.kubernetes.io/ssl-protocols: "TLSv1.3"`).
- **Rate Limiting**: `SecurityFilters` sliding window — `1000 req/min` per authenticated `sub`, `100 req/min` per anonymous IP, backed by Redis `INCR`/`EXPIRE` when Redis is active (JVM `ConcurrentHashMap` fallback locally), emitting `429` and `X-RateLimit-*` headers.
- **CORS**: Explicit `CORS_ORIGIN` whitelist with `allowCredentials = true` in `SecurityConfig.corsConfigurationSource`.
- **CSRF Protection**: Double-submit `XSRF-TOKEN` cookie matched against `X-CSRF-Token` header on mutating requests (`SecurityFilters.java:95-108`).
- **OWASP Security Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `X-XSS-Protection`, `Strict-Transport-Security`, and `Content-Security-Policy: default-src 'self'`.
- **XSS Sanitization & Startup Validation**: `SecurityFilters.sanitizeHtml` strips `<script>` / `on*=` attributes and encodes angle brackets; `SecurityStartupValidator` aborts `prod` startup if hardcoded fallback secrets or `seed-demo-data: true` are detected.

### 5.4 Code & API Examples (Spring Boot 3 / Java 21)

**Create Product Request (`POST /api/v1/vendors/vend_apex/products`):**
```http
POST /api/v1/vendors/vend_apex/products HTTP/1.1
Authorization: Bearer <accessToken>
Content-Type: application/json
X-CSRF-Token: <csrfToken>

{
  "name": "Product Name",
  "description": "Product description",
  "basePrice": 29.99,
  "sku": "PROD-001",
  "status": "DRAFT"
}
```

**Success Response (`201 Created`):**
```json
{
  "id": "prod_a1b2c3d4e5f6",
  "tenantId": "tenant_apex",
  "vendorId": "vend_apex",
  "name": "Product Name",
  "sku": "PROD-001",
  "status": "DRAFT",
  "version": 1,
  "createdAt": "2026-12-19T11:15:00Z",
  "_links": {
    "self": { "href": "/api/v1/vendors/vend_apex/products/prod_a1b2c3d4e5f6" },
    "items": { "href": "/api/v1/vendors/vend_apex/products" },
    "skus": { "href": "/api/v1/vendors/vend_apex/products/prod_a1b2c3d4e5f6/skus" },
    "vendor": { "href": "/api/v1/vendors/vend_apex" }
  }
}
```

**Spring Controller & Security Chain Pattern (`ProductController.java` & `SecurityConfig.java`):**
```java
@PostMapping("/products")
public ResponseEntity<Map<String, Object>> createProduct(@AuthenticationPrincipal AuthPrincipal user,
                                                         @PathVariable("id") String vendorId,
                                                         @RequestBody Map<String, Object> body,
                                                         HttpServletRequest request) {
    Map<String, Object> created = productService.createProduct(
            user, vendorId, body,
            GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    return ResponseEntity.status(HttpStatus.CREATED).body(created);
}
```

---

## 6. TECHNICAL STACK & INFRASTRUCTURE

### 6.1 Backend Technology Stack (Verified Against `backend/pom.xml` & `src/`)

| Component | Documented (Original Spec) | Actual in Repo (Verified) | Traceability / Status |
|---|---|---|---|
| Runtime | Node.js 20 LTS | **Java 21 (Eclipse Temurin)** | `backend/pom.xml`, `backend/Dockerfile` |
| Build Tool | npm | **Apache Maven 3.9.9 (`mvnw.cmd`)** | `backend/mvnw.cmd`, `.github/workflows/ci.yml` |
| Web Framework | Express.js + TypeScript | **Spring Boot 3.4.1 (`spring-boot-starter-web`, `security`, `websocket`, `actuator`, `validation`)** | `backend/pom.xml` |
| ORM | Prisma | **Spring Data JPA / Hibernate 6.6.4** | `backend/pom.xml`, `repository/*.java` |
| Schema Migrations | Prisma Migrate | **Hibernate `ddl-auto` + manual SQL (`rls.sql`, `partitioning.sql`)**; **Flyway/Liquibase**: *Planned* | `application.yml`, `application-prod.yml` |
| Database | PostgreSQL 15 | **H2 (PG mode) local/test + PostgreSQL 15 (`org.postgresql`) `prod`** | `application.yml`, `application-prod.yml`, `docker-compose.yml` |
| Cache Layer | Redis 7 | **Spring Data Redis 3.4 / Lettuce (`RedisCacheClient` + `StringRedisTemplate`) + `CacheService` in-memory fallback** | `backend/pom.xml`, `RedisCacheClient.java`, `CacheService.java`, `docker-compose.yml` |
| Message Queue | RabbitMQ / AWS SQS | **Spring AMQP (`spring-boot-starter-amqp`, `RabbitTemplate` + `@RabbitListener`)** with in-JVM async fallback (`DomainEventBus`, `OrderEventAsyncSubscriber`) | `backend/pom.xml`, `AmqpMessagingConfig.java`, `DomainEventBus.java`, `docker-compose.yml` |
| Search Engine | Elasticsearch 8 | **PostgreSQL native `to_tsvector` GIN FTS + H2 multi-token SQL search**; **Elasticsearch 8**: *Not used* | `ProductRepository.java`, `ProductService.java`, `db/rls.sql` |
| File Storage | AWS S3 | **AWS SDK for Java v2 (`software.amazon.awssdk:s3`, `S3Client.putObject`)** + local tenant folder fallback (`aws_s3_bucket` in TF) | `backend/pom.xml`, `ObjectStorageService.java`, `infra/terraform/main.tf` |
| Backend Testing | Jest | **JUnit 5 + Mockito + Spring Boot Test (`MockMvc`) + Spring Security Test + `spring-rabbit-test` + Testcontainers (`postgresql`, `rabbitmq`, `junit-jupiter`)** | `backend/pom.xml`, `EcommercePlatformIntegrationTest.java`, `JavaStackLibrariesTest.java`, `PostgresAndRabbitTestcontainersTest.java` |

### 6.2 Frontend Technology Stack (`frontend/package.json`)

| Layer | Technology (Repo) | Purpose |
|---|---|---|
| Framework | **React `^18.3.1` + TypeScript `^5.7.2` + Vite `^6.0.6`** | Modular SPA UI, fast HMR, proxy dev server (`vite.config.ts`) |
| State Management | **Redux Toolkit `^2.5.0` + `react-redux` `^9.2.0`** | `authSlice` & `platformSlice` state management |
| Styling | **Tailwind CSS `^3.4.17`** | Enterprise dark-mode responsive UI & collapsible sidebar |
| Charts & Graphs | **Recharts `^2.15.0`** | Area & bar visualizations in `AnalyticsDashboard.tsx` |
| Forms | **React Hook Form `^7.54.2`** | Auth, catalog, inventory, and order modal forms |
| Icons | **Lucide React `^0.468.0`** | UI iconography |
| Testing | **Vitest `^2.1.8` + React Testing Library `^16.1.0` + jsdom `^25.0.1`** | Unit/component test suite (replaces Jest) |

### 6.3 DevOps & Infrastructure

| Service | Repo Artifact | Verification Status |
|---|---|---|
| Containerization | `backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml` | Multi-stage JDK 21 & Node 20/Nginx 1.27 definitions in repo |
| Orchestration | `infra/k8s/api-deployment.yaml`, `worker-deployment.yaml`, `ingress-config.yaml` | Deployment, Service, HPA, headless Worker, ConfigMap, Secret template, TLS 1.3 Ingress |
| CI/CD | `.github/workflows/ci.yml` | `mvn -B verify`, Trivy FS, optional SonarQube, Vitest/Vite build, blocking `npm audit`, GHCR Docker push, `kubectl` rollout/rollback, optional ZAP DAST |
| Monitoring | `MetricsRegistry.java`, `/metrics`, `infra/monitoring/{prometheus.yml,alert-rules.yml,alertmanager.yml,grafana-dashboard.json}` | Micrometer + custom Prometheus gauges/counters |
| Logging | `JsonLogLayout.java`, `logback-spring.xml`, `infra/monitoring/logstash.conf` | JSON-lines logging (`./logs/application.jsonl`) with `requestId` MDC |
| Static Analysis & Coverage | `sonar-project.properties`, `backend/pom.xml` (`jacoco-maven-plugin`) | SonarQube configured + **JaCoCo `0.8.12`** `prepare-agent`, `report`, and `80%` `LINE` coverage `check` enforced on `mvn verify`; **Checkstyle**: *Planned* |
| APM | *(None in repo)* | **DataDog / New Relic JVM agent**: *Target state* |
| IaC | `infra/terraform/main.tf` | VPC, private AZ subnets, Multi-AZ RDS + `us-west-2` + `eu-west-1` replicas, 3-node Redis 7, S3, KMS, SQS, EKS cluster & node group |

---

## 7. IMPLEMENTATION PATTERNS

### 7.1 Repository Pattern

17 Spring Data JPA `JpaRepository` interfaces in `com.commercecore.repository` abstract H2/PostgreSQL persistence, composite keyset pagination (`findFirstPage`, `findAfterCursor`), and PostgreSQL native FTS (`searchProductsPostgresFts`).

### 7.2 Service Layer Pattern

Domain services (`ProductService`, `InventoryService`, `OrderService`, `AnalyticsService`, `AnalyticsEtlService`, `AuthService`, `DataArchivalService`) isolate business invariants, `@Transactional` boundaries, inventory reservations, and audit events from `@RestController` endpoints.

### 7.3 Dependency Injection

Uses **Spring IoC container** constructor injection across all `@RestController`, `@Service`, `@Component`, and filter beans — zero field injection, allowing clean unit mocking and Spring context wiring.

### 7.4 Error Handling Strategy

- **Custom Exception Hierarchy (`com.commercecore.exception`)**: Base `ApiException` with subclasses `AppError`, `ValidationError`, `NotFoundError`, `UnauthorizedError`.
- **Centralized Handler**: `@RestControllerAdvice` (`GlobalExceptionHandler.java`) handles `ApiException`, `MethodArgumentNotValidException`, `HttpMessageNotReadableException`, `DataIntegrityViolationException`, and generic fallback `Exception`.
- **Contextual Logging & Client-Safe Output**: Logs `code`, HTTP method + URI, resolved user principal, and SLF4J MDC `requestId`; hides internal stack traces on `500 INTERNAL_ERROR`.

### 7.5 Event-Driven Architecture

- **Event Sourcing / Immutable Audit Trail**: `DomainEventBus.publish` writes every domain event synchronously to `audit_logs` and keeps an in-memory bounded history for tenant-scoped streams (`GET /api/v1/events`, `/ws`).
- **Async Event Handlers**: `OrderEventAsyncSubscriber` registers via `DomainEventBus.subscribeAsync(...)` (`CompletableFuture.runAsync`) to persist post-delivery loyalty/review notifications (`notification_outbox`).
- **Compensation Rollback**: `OrderService.createOrder` catches reservation failures mid-order, releases all earlier line-item holds, and emits `order.compensation_rollback`.

---

## 8. PERFORMANCE & SCALABILITY

### 8.1 Caching Strategy

| Cache Layer | Implemented Mechanism | TTL | Invalidation |
|---|---|---|---|
| Shared / App Cache | `RedisCacheClient` (`StringRedisTemplate` via Spring Data Redis / Lettuce) + `CacheService` fallback | 1 hour (`products`, `vendors`, `categories`), 30 min (`analytics`) | `invalidatePrefix(...)` on writes |
| CDN / Static Cache | `frontend/nginx.conf` static asset headers (`24h`, `immutable`) | 24 hours | Asset hashing via Vite (`[hash].js`) *(External CDN provider: Target state)* |
| Client-side Cache | `clientCache` in `frontend/src/api/client.ts` | Configurable (`VITE_CLIENT_CACHE_TTL_MS`, 60s default) | Cleared on any non-GET mutation or token change |

### 8.2 Database Optimization & Pooling

- **N+1 Prevention**: `ProductService.groupSkus` batch-loads SKUs (`findByProductIdIn...`); `InventoryService.enrichLevels` batch-loads SKUs, products, and warehouses (`findAllById`).
- **Connection Pooling**: **HikariCP** configured in `application-prod.yml` (`minimum-idle: 20`, `maximum-pool-size: 100`) and read-replica pool in `RlsDataSourceConfig.java`. **PgBouncer**: *Target state* (referenced in `infra/k8s/ingress-config.yaml`).
- **Read Replicas**: `RlsDataSourceConfig` routes `@Transactional(readOnly = true)` (such as `AnalyticsService`) to a separate `HikariDataSource` when `READ_REPLICA_URL` is configured.
- **Partitioning & Vacuum**: Reference PostgreSQL table partitioning & commented `pg_cron` `VACUUM ANALYZE` scripts provided in `db/partitioning.sql` (*Target DB maintenance*).

### 8.3 API Performance Targets *(Target SLAs — Load Testing Pending)*

| Endpoint Category | Target p95 Latency | Target p99 Latency | Target Throughput | Verification Status |
|---|---|---|---|---|
| Read (cached) | 50 ms | 100 ms | 10,000 req/s | *Target SLA (single-node H2 untested at load)* |
| Read (DB query) | 200 ms | 500 ms | 5,000 req/s | *Target SLA* |
| Write (create) | 300 ms | 800 ms | 1,000 req/s | *Target SLA* |
| Search (full-text) | 500 ms | 1,200 ms | 500 req/s | *Target SLA* |
| Analytics (aggregation) | 1,000 ms | 3,000 ms | 100 req/s | *Target SLA* |

### 8.4 Horizontal Scalability

- Stateless `SessionCreationPolicy.STATELESS` API services (`SecurityConfig.java`), DB-backed rotated JWT keys (`jwt_keys`), Spring Data Redis rate-limiting/caching (`RedisCacheClient`), Spring AMQP event bus (`AmqpMessagingConfig`), Kubernetes HPA (`minReplicas: 3`, `maxReplicas: 10`, CPU 70%, memory 80%), and dedicated headless Worker pods (`worker-deployment.yaml`).

---

## 9. SECURITY CONSIDERATIONS

### 9.1 Data & Secrets Security

- **Encryption at Rest**: `AesGcmEncryption` (`AES/GCM/NoPadding`, 12-byte random IV, 128-bit tag) encrypts order `shippingAddress` and persisted `jwt_keys.encrypted_secret`.
- **Encryption in Transit**: `TLSv1.3` enforced in `application-prod.yml` and K8s `ingress-config.yaml`.
- **Key & Secrets Management**: `aws_kms_key` in Terraform; `SecurityStartupValidator` rejects dev fallback secrets in `prod`. **HashiCorp Vault SDK**: *Target state* (injected via env vars / K8s `Secret`).
- **Database Encryption (TDE)**: `storage_encrypted = true` on `aws_db_instance` resources in `infra/terraform/main.tf`.

### 9.2 Application Security

- Default-deny Spring Security filter chain + RBAC permission & tenant/warehouse scoping (`RbacGuard`)
- Trivy FS vulnerability scan (`CRITICAL,HIGH`) & blocking `npm audit --audit-level=high` in `.github/workflows/ci.yml`
- SonarQube static analysis (`sonar-project.properties`) & OWASP ZAP DAST baseline job (`.github/workflows/ci.yml`)
- **JaCoCo `0.8.12`** coverage report & `80%` line gate (`backend/pom.xml`); **Checkstyle**: *Planned*

### 9.3 Access Control & Compliance

- AWS IAM (`aws_iam_role`) & EKS node roles in Terraform
- RFC 6238 TOTP MFA backend & UI + 30-minute refresh inactivity timeout (currently user opt-in rather than mandatory on seeded accounts)
- **GDPR**: Personal data export (`GET /api/v1/auth/export-my-data`) and anonymization/erasure (`DELETE /api/v1/auth/me`) while retaining anonymized financial audit trails (`AuditLog` 7-year archive policy)
- **PCI-DSS**: Delegated tokenization via `PaymentGatewayService` (Stripe REST / sandbox vault — no raw PAN card storage)

---

## 10. DEPLOYMENT ARCHITECTURE

### 10.1 Deployment Environments

| Environment | Infrastructure Source | Region | Compute / DB |
|---|---|---|---|
| Development | `application.yml`, `docker-compose.yml` | Local | Embedded H2 (PG mode) or Compose PG 15 + Redis 7 |
| Staging | `.github/workflows/ci.yml`, `infra/k8s/` | `us-east-1` | EKS `staging` namespace, auto-deployed from `main` |
| Production | `infra/k8s/`, `infra/terraform/main.tf` | `us-east-1` + `us-west-2` replica | EKS HPA (3–10 API pods, 2 CPU / 2Gi; Worker pods, 1 CPU / 1Gi; `--spring.main.web-application-type=none`), RDS Multi-AZ |
| Disaster Recovery | `infra/terraform/main.tf` | `eu-west-1` | Cross-region RDS read replica (`postgres_dr_replica`), 35d PG backups, 7d Redis snapshots, 90d S3 noncurrent retention |

### 10.2 CI/CD Pipeline (`.github/workflows/ci.yml`)

```yaml
# Verified repository Maven & React CI stages:
1. Checkout & Temurin JDK 21 -> `mvn -B verify` (backend/) [JUnit 5 integration tests]
2. Trivy FS dependency/vuln scan (`CRITICAL,HIGH`) + conditional SonarQube (`sonar-project.properties`)
3. Node 22 -> `npm ci && npm run build && npm test && npm audit --audit-level=high` (frontend/)
4. Docker Build & Push to GHCR (`ghcr.io/commercecore/ecommerce-{api,frontend}:${GITHUB_SHA}`) on `main`
5. `kubectl apply -f infra/k8s/ --namespace=staging` & rollout wait
6. Conditional OWASP ZAP baseline DAST against `${STAGING_BASE_URL}`
7. Environment-gated Production `kubectl` rollout + `/api/v1/health` smoke check + automatic `kubectl rollout undo` on failure
```

### 10.3 Kubernetes Deployment (`infra/k8s/`)

- **API Pods (`api-deployment.yaml`)**: `2000m` CPU / `2Gi` RAM limits (`1000m`/`1Gi` requests), `APP_WORKER_ENABLED=false`, `/api/v1/health` readiness & liveness probes, HPA (`3–10` replicas)
- **Worker Pods (`worker-deployment.yaml`)**: Runs `app.jar --spring.main.web-application-type=none` (`APP_WORKER_ENABLED=true`), `1000m` CPU / `1Gi` RAM limits
- **Config, Secrets & Ingress (`ingress-config.yaml`)**: `commercecore-config`, `commercecore-secrets`, TLS 1.3 `ecommerce-ingress`

### 10.4 Monitoring & Alerting (`MetricsRegistry.java` + `infra/monitoring/`)

- Exposes Prometheus text metrics (`GET /metrics`) and JSON telemetry (`GET /api/v1/metrics/summary`): request totals, route `p50`/`p95`/`p99` latencies, error rate, JVM memory, disk total/usable MB, throughput RPS, orders total, revenue, and low-stock alerts.
- Declarative configs shipped for Prometheus scrape (`prometheus.yml`), alert thresholds (`alert-rules.yml`), PagerDuty/Alertmanager routing (`alertmanager.yml`), Grafana (`grafana-dashboard.json`), and Logstash (`logstash.conf`).

---

## 11. DEVIATIONS FROM ORIGINAL SPEC & REMAINING TARGET-STATE GAPS

This section enumerates **every discrepancy** between the original specification ([ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md](../ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md)) and the actual codebase as built.

### 11.1 Intentional Java Technology Stack Deviations (Code vs. Original Spec)

| Spec Section | Original Spec Technology | Built Implementation in Repo | Rationale / Traceability |
|---|---|---|---|
| Sec 6.1 | Node.js 20 LTS | **Java 21 (Temurin)** | `backend/pom.xml`, `backend/Dockerfile` — Backend built on JVM |
| Sec 6.1 | Express.js + TypeScript | **Spring Boot 3.4.1** (MVC, Security, Validation, WebSocket, Actuator) | `backend/pom.xml` — Enterprise Java framework |
| Sec 6.1 | Prisma ORM & Migrate | **Spring Data JPA / Hibernate 6.6.4** (`ddl-auto` + manual SQL) | `backend/pom.xml`, `application.yml` — JPA entity/repository layer |
| Sec 6.1 / 4.1 | Elasticsearch 8 | **PostgreSQL native `to_tsvector` GIN FTS + H2 multi-token SQL search** | `ProductRepository.java`, `ProductService.java`, `db/rls.sql` |
| Sec 6.2 | Jest (Frontend) | **Vitest `^2.1.8` + React Testing Library `^16.1.0`** | `frontend/package.json`, `vite.config.ts` — Vite-native runner |
| Sec 6.1 / 7.3 | Node IoC / Express error middleware | **Spring IoC Constructor Injection + `@RestControllerAdvice` (`GlobalExceptionHandler`)** | Spring Boot native DI & exception handling |
| Sec 8.2 | PgBouncer | **HikariCP (`min 20, max 100`)** (`PgBouncer` *Target state* in K8s Secret URI) | `application-prod.yml`, `RlsDataSourceConfig.java` |
| Sec 4.4.4 / UI | Unspecified BI/Storefront details | Added **Customer Storefront**, **WebSocket `/ws` live stream**, **Staff Provisioning (`/vendors/{id}/users`)**, **SKU Price History**, **GDPR endpoints**, and **Shipping Label endpoint** | Implemented extensions verified in controllers & React modules |

### 11.2 Spec Requirements Still Partially Met or Target-State (Not Yet Fully Provisioned in Runtime)

1. **Database Migrations (Flyway / Liquibase — *Planned*)**: Hibernate `ddl-auto` updates/validates entity tables, while `db/rls.sql` and `db/partitioning.sql` are standalone SQL files rather than versioned Flyway/Liquibase migrations executed automatically by Spring Boot.
2. **Table Partitioning & Nightly `VACUUM ANALYZE` (*Target state*)**: `partitioning.sql` creates separate `partitioned_analytics.*_part` tables; live JPA entities still read/write unpartitioned `public.*` tables.
3. **External Message Broker Runtime (`Spring AMQP / RabbitMQ` — *Env-dependent*)**: Spring AMQP (`AmqpMessagingConfig`, `RabbitTemplate`, `@RabbitListener`) and `docker-compose.yml` `rabbitmq` service are wired in code; local dev without Docker falls back to `DomainEventBus` in-JVM async handlers (`notification_outbox`), while `aws_sqs_queue` is declared in Terraform.
4. **AWS SDK S3 Uploads & CDN Distribution (*Env-dependent / Target state*)**: `ObjectStorageService` uses **AWS SDK for Java v2 (`S3Client.putObject`)** whenever `S3_BUCKET` is configured (falling back to `./data/object-storage/{tenantId}/` offline); CloudFront CDN provider remains external infra.
5. **External Redis 7 Runtime & Read Replicas (*Env-dependent*)**: Both **Spring Data Redis (`RedisCacheClient` + `StringRedisTemplate`)** and `RlsDataSourceConfig` (`READ_REPLICA_URL`) work when `REDIS_HOST` / `READ_REPLICA_URL` point to live instances, while local dev runs with single-node H2 and in-memory `CacheService`.
6. **Dedicated OLAP Warehouse (`Sec 4.4.3` — *Target state*)**: `AnalyticsEtlService` populates daily `analytics_daily_snapshots`, while detailed drill-down analytics still query primary OLTP tables.
7. **Live Stripe Gateway SDK (`Sec 4.3` / `9.4`)**: Uses raw `java.net.http.HttpClient` against Stripe `/v1/payment_intents` only when `STRIPE_API_KEY` is provided, defaulting to deterministic local sandbox vault; `capture` and `refund` do not yet call live Stripe REST endpoints.
8. **Code Quality & Test Tooling (`JaCoCo`, `Testcontainers`, `Checkstyle`)**: **JaCoCo `0.8.12`** (generating reports & enforcing an `80%` `LINE` coverage gate in `backend/pom.xml`, measured at **82.33%**) and **Testcontainers** (`PostgreSQLContainer` + `RabbitMQContainer`) are configured and run via `mvn verify` (Docker required for Testcontainers execution); **Checkstyle** remains *Planned*, and SonarQube / OWASP ZAP CI steps require external `SONAR_TOKEN` / `STAGING_BASE_URL` secrets.
9. **Mandatory MFA Enforcement (`Sec 9.3`)**: TOTP MFA setup UI and login verification are implemented cleanly, but seeded/admin accounts default to `mfaEnabled = false`.
10. **Strict Bean Validation DTOs (`Sec 5.1` / `5.3`)**: `GlobalExceptionHandler` handles `MethodArgumentNotValidException`, yet several controllers still accept untyped `Map<String, Object>` bodies validated imperatively in services rather than `@Valid` DTO records.
11. **HashiCorp Vault & APM Agents (`Sec 6.3` / `9.1` — *Target state*)**: Secrets are read from environment variables/K8s `Secret` with no Vault client; Prometheus + JSON logs exist, while DataDog/New Relic agents and live ELK/Grafana containers are not deployed locally.
12. **Verified Latency & Throughput SLAs (`Sec 8.3`)**: Production PostgreSQL/EKS p95/p99 latency (`<= 50ms–1000ms`) and `10,000 req/s` throughput targets have not been benchmarked with a load generator (k6/JMeter/Gatling).
