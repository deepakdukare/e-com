# Fix Log — Java Spec Audit Remediation

Tracks each gap closed against [AUDIT_REPORT_JAVA.md](./AUDIT_REPORT_JAVA.md) and [ARCHITECTURE_JAVA.md](./ARCHITECTURE_JAVA.md).

## Gap 1: Profile-Driven Mandatory MFA Policy, Bean Validation DTOs, Prod Secret Guard & Refresh Reuse
- **Spec requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 5.1, 5.2.1, 5.3, 9.1, 9.3, 11.2 #9 & #10 (strict `@Valid` DTOs across controllers, fail-fast `prod` secrets/CORS/seed checks, profile-driven `app.mfa-enforced-roles` & `app.cookie-secure`, refresh-token rotation + reuse family revocation).
- **Files changed:** `backend/src/test/java/com/commercecore/EcommercePlatformIntegrationTest.java` (verified `AuthController`, `ProductController`, `OrderController`, `InventoryController`, `VendorController` already use `@Valid` DTO records, `SecurityStartupValidator` fails fast in `prod`, `AppProperties` & `application-prod.yml` drive `mfa-enforced-roles: ADMIN,VENDOR_OWNER` and `cookie-secure: true`).
- **Tests added/updated:**
  - `EcommercePlatformIntegrationTest.beanValidationDtosRejectInvalidPayloadsWithFieldDetails` — added `VendorDtos` (`CreateCategoryRequest`, `CreateVendorRequest`) validation checks.
  - `EcommercePlatformIntegrationTest.profileDrivenMfaPolicyCookieSecureAndRefreshReuseVerified` — fixed admin email assertion, added `VENDOR_OWNER` MFA enforcement check (`MFA_ENROLLMENT_REQUIRED`), enrolled TOTP `MFA_REQUIRED` / `MFA_INVALID` / valid TOTP code login verification with clean teardown.
- **Results:** `mvnw.cmd -B test` passed (`Tests run: 22, Failures: 0, Errors: 0, Skipped: 1`), `npm test --prefix frontend` passed (`7/7`), `npm run build --prefix frontend` passed (`dist/` built cleanly).

## Gap 2: Payment Gateway Interface, Live Stripe `authorize`/`capture`/`refund`, & Collision Resolution
- **Spec requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 4.3.2, 9.4, 11.2 #7 (Stripe PaymentIntents REST `authorize`/`capture`/`refund` when `STRIPE_API_KEY` is configured, HMAC-SHA256 webhook verification, deterministic local/dev sandbox adapter when unconfigured).
- **Collision resolution:** During initial Gap 2 work, a concurrent writer created `PaymentGatewayClient.java` and updated `PaymentGatewayService.java`, `Order.java`, `OrderService.java`, `InventoryService.java`, `JavaStackLibrariesTest.java`, and `EcommercePlatformIntegrationTest.java`. Upon re-reading disk after all other processes stopped, `PaymentGatewayClient.java` was already removed in the working tree and `PaymentGateway.java` remained as the single active interface implemented by `PaymentGatewayService.java` (with both 2-arg and 3-arg `capture`/`refund` overloads, `Idempotency-Key` headers, and persisted `Order.paymentTransactionId`). The IDE background compiler (`jdt.ls`) also raced with `mvnw clean test` on `backend/target/classes`; re-running `mvnw -B test` once `target/classes` finished compiling produced a fully green build.
- **Files verified on disk:**
  - `backend/src/main/java/com/commercecore/service/PaymentGateway.java` (single interface retained; `PaymentGatewayClient.java` deleted in working tree)
  - `backend/src/main/java/com/commercecore/service/PaymentGatewayService.java` (`authorize`, 2-arg & 3-arg `capture`/`refund`, `Idempotency-Key`, `verifyWebhookSignature`, `pci-delegated-sandbox` fallback)
  - `backend/src/main/java/com/commercecore/domain/Order.java` (`payment_transaction_id` column)
  - `backend/src/main/java/com/commercecore/service/OrderService.java` (persists `paymentTransactionId`, calls `capture` on `DELIVERED`, `refund` + `InventoryService.restockFulfilledStock` on `CANCELLED`/`RETURNED`)
  - `backend/src/main/java/com/commercecore/service/InventoryService.java` (`restockFulfilledStock` under `PESSIMISTIC_WRITE`)
- **Tests passing:**
  - `PaymentGatewayServiceTest` (`4/4` — embedded `HttpServer` verifying real `POST /v1/payment_intents`, `/capture`, `/v1/refunds`, HTTP error handling, sandbox mode, HMAC-SHA256 webhook verification)
  - `JavaStackLibrariesTest.stripePaymentGatewayCallsAuthorizeCaptureAndRefundEndpointsWithHttpClient` (`5/5` class total)
  - `EcommercePlatformIntegrationTest.strictOrderStateMachineTransitionsAndFulfillmentRestockVerified` (`19/19` class total)
- **External infra note:** Live Stripe execution (`STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`) **needs external config**; local/dev runs `pci-delegated-sandbox`.
- **Results:** `mvnw.cmd -B test` passed (`Tests run: 29, Failures: 0, Errors: 0, Skipped: 1`), `npm test --prefix frontend` passed (`7/7`), `npm run build --prefix frontend` passed (`dist/` built cleanly).

## Gap 3: Cache Invalidation, N+1 Query Prevention, Product Status Workflow & Index Alignment
- **Spec requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 3.2, 3.3, 4.1.2, 8.1, 8.2 (invalidate caches on updates, batch-load EAGER collections and avoid full-table scans, align FK/lookup indexes in JPA and PostgreSQL DDL, enforce `DRAFT -> ACTIVE -> ARCHIVED` product transitions).
- **Files changed:**
  - `backend/src/main/java/com/commercecore/domain/Product.java` — `@BatchSize(size = 50)` on `categories`.
  - `backend/src/main/java/com/commercecore/domain/Order.java` — added `idx_orders_customer_id` index (`@BatchSize(size = 50)` already present on `items` & `shipments`).
  - `backend/src/main/java/com/commercecore/domain/Shipment.java` — added `idx_shipments_tenant` index.
  - `backend/src/main/java/com/commercecore/repository/ShipmentRepository.java` — added `findByOrderVendorId(String vendorId)`.
  - `backend/src/main/java/com/commercecore/service/AnalyticsService.java` — replaced `shipmentRepo.findAll()` vendor filter with `shipmentRepo.findByOrderVendorId(vendorId)`.
  - `backend/src/main/java/com/commercecore/service/ProductService.java` — invalidated `analytics:` cache alongside `products:` on all 5 mutation paths; tightened `ALLOWED_STATUS_TRANSITIONS` so `ACTIVE -> ARCHIVED` only (no `ACTIVE -> DRAFT`).
  - `backend/src/main/resources/db/rls.sql` — added `idx_orders_customer_id` and `idx_shipments_tenant`.
  - `backend/src/main/java/com/commercecore/infrastructure/ObjectStorageService.java` — verified traversal sanitization (`replace("..", "_")` + normalized `baseDir` check) matches `JavaStackLibrariesTest`.
- **Tests added/updated:**
  - `EcommercePlatformIntegrationTest.cacheInvalidationBatchSizingAndEntityIndexesVerified` — checks `idx_orders_customer_id`, `idx_shipments_tenant`, `ShipmentRepository.findByOrderVendorId`, and `analytics:` cache invalidation on SKU price & stock adjustments.
- **Results:** Passed (`31/31` tests before coverage expansion; `0` failures).

## Gap 4: JaCoCo 90% Coverage Gate
- **Spec requirement:** `docs/AUDIT_REPORT_JAVA.md` Rank 6 & `docs/ARCHITECTURE_JAVA.md` Sec 10.2 (raise JaCoCo minimum line coverage from `80%` to `90%`).
- **Files changed:**
  - `backend/pom.xml` — verified JaCoCo `0.8.12` bundle `LINE` coverage gate at `0.90`.
  - `backend/src/test/java/com/commercecore/BackendCoverageTest.java` — added unit tests for `GlobalExceptionHandler`, `ValidationError`, `AppError`, `ApiException`, `CacheService`, `AppProperties`, and `RlsDataSourceConfig`.
  - `backend/src/test/java/com/commercecore/EcommercePlatformIntegrationTest.java` — added coverage for order analytics/detail, inventory filters & invalid state, reverse-order transfer locking, malformed cursor, logout, and product soft delete.
- **Results:** `jacoco:check` passed (`Lines: 3967/4372 (90.74%), Branches: 1016/1640 (61.95%)`).

## Gap 5: Flyway Database Migrations
- **Spec requirement:** `docs/AUDIT_REPORT_JAVA.md` Rank 1 (code-fixable portion) & `docs/ARCHITECTURE_JAVA.md` Sec 3.3 / 11.2 #1 (replace standalone manual DDL with versioned Flyway migrations).
- **Files changed:**
  - `backend/pom.xml` — added `org.flywaydb:flyway-core` and `org.flywaydb:flyway-database-postgresql`.
  - `backend/src/main/resources/db/migration/V1__baseline_schema.sql` — baseline DDL covering all 17 JPA entities + `product_categories` join table, unique constraints, FKs, and indexes (PostgreSQL 15 & H2 PG-mode compatible).
  - `backend/src/main/resources/db/migration-postgresql/V2__rls_and_pg_indexes.sql` — PostgreSQL-only RLS policies, GIN FTS index, and partial indexes (kept outside `db/migration` so H2 never executes PG-specific PL/pgSQL).
  - `backend/src/main/resources/application.yml` (`FLYWAY_ENABLED:false` default for local H2 dev) & `application-prod.yml` (`FLYWAY_ENABLED:true`, `locations: classpath:db/migration,classpath:db/migration-postgresql`, `baseline-on-migrate: true`).
- **Tests added:**
  - `backend/src/test/java/com/commercecore/FlywayMigrationTest.java` — applies `V1__baseline_schema.sql` on an empty H2 PG-mode DB with Hibernate `ddl-auto: validate` and verifies `V2__rls_and_pg_indexes.sql` exists on classpath.
- **External infra note:** Live PostgreSQL 15 execution of `V2__rls_and_pg_indexes.sql` **needs external config** (Docker/Postgres 15 runtime).
- **Results:** Passed (`FlywayMigrationTest` 1/1).

## Gap 6: Checkstyle Quality Gate & CI Workflow Fix
- **Spec requirement:** `docs/AUDIT_REPORT_JAVA.md` Rank 6 & `docs/ARCHITECTURE_JAVA.md` Sec 9.2 / 10.2 (Checkstyle enforcement in Maven `verify` and accurate GitHub Actions gating).
- **Files changed:**
  - `backend/config/checkstyle/checkstyle.xml` — pragmatic ruleset (`FileTabCharacter`, `UnusedImports`, `RedundantImport`, `IllegalImport`, `MissingOverride`, `EqualsHashCode`, `OneStatementPerLine`, `SimplifyBooleanExpression`, `EmptyStatement`, no `System.out`/`printStackTrace`).
  - `backend/pom.xml` — added `maven-checkstyle-plugin:3.6.0` bound to `verify` (`failsOnError: true`).
  - `.github/workflows/ci.yml` — moved `SONAR_TOKEN`, `SONAR_HOST_URL`, `STAGING_KUBECONFIG`, and `STAGING_BASE_URL` to job-level `env:` so `if:` guards evaluate correctly (Dockerfiles & `docker-compose.yml` already hardened with non-root user, healthchecks, and required env vars).
- **Final Verification Results:**
  - `mvnw.cmd -B verify`: **`BUILD SUCCESS`** (`Tests run: 36, Failures: 0, Errors: 0, Skipped: 1`; `jacoco:check` **90.74% lines / 61.95% branches**; `checkstyle:check` **0 violations**).
  - `npm test --prefix frontend`: **`7/7` passed**.
  - `npm run build --prefix frontend`: **`tsc && vite build` exited `0`**.

---

## Gap 3 — Correctness & Payment Settlement: Stripe Capture/Refund Client + Strict Order State-Machine Validation (`AUDIT_REPORT_JAVA.md` Ranked Gap #2 / Sec D)
- **Gap & Requirement:** Payment capture/refund and order lifecycle state validation (`docs/ARCHITECTURE_JAVA.md` Sec 4.3.2 & `AUDIT_REPORT_JAVA.md` Ranked Gap #2) needed complete Stripe `capture`/`refund` endpoints when `STRIPE_API_KEY` is present plus fulfillment restock & re-reservation across `READY_TO_SHIP -> CANCELLED`, `DELIVERED -> RETURNED`, and `FAILED -> CONFIRMED`.
- **Files Changed:**
  - `backend/src/main/java/com/commercecore/service/PaymentGatewayService.java` (implements `PaymentGateway` with real Stripe `POST /v1/payment_intents/{id}/capture`, `POST /v1/refunds`, and fail-closed `FAILED` responses when `STRIPE_API_KEY` is set; deterministic sandbox fallback otherwise).
  - `backend/src/main/java/com/commercecore/domain/Order.java` (added `payment_transaction_id`).
  - `backend/src/main/java/com/commercecore/service/InventoryService.java` (added `restockFulfilledStock`).
  - `backend/src/main/java/com/commercecore/service/OrderService.java` (wired `PaymentGateway`, re-reserves on `FAILED -> CONFIRMED`, restocks + refunds on `READY_TO_SHIP -> CANCELLED` / `DELIVERED -> RETURNED`).
- **Tests Added:**
  - `PaymentGatewayServiceTest` (4 existing + updated HTTP server tests for `authorize`, `capture`, `refund`, `402` failure, missing order fail-closed, HMAC webhook)
  - `JavaStackLibrariesTest.stripePaymentGatewayCallsAuthorizeCaptureAndRefundEndpointsWithHttpClient`
  - `EcommercePlatformIntegrationTest.strictOrderStateMachineTransitionsAndFulfillmentRestockVerified`
- **Results:**
  - `mvnw.cmd -B clean test`: `Tests run: 28, Failures: 0, Errors: 0, Skipped: 1` (`PostgresAndRabbitTestcontainersTest` skipped without Docker).
  - `npm test --prefix frontend`: `7 passed (7)` (`492ms`).
  - `npm run build --prefix frontend`: `tsc && vite build` succeeded (`5.06s`).
- **External Config Boundary:** Live Stripe charges/refunds require external `STRIPE_API_KEY` and `STRIPE_WEBHOOK_SECRET` (**needs external config**).

---

## Gap 4 — Performance: Cache Invalidation on Updates, N+1 Batching & Index Verification (`AUDIT_REPORT_JAVA.md` Sec A & I)
- **Gap & Requirement:** Dashboard analytics read caching & mutation invalidation (`docs/ARCHITECTURE_JAVA.md` Sec 8.1) and N+1 collection query avoidance + schema indexing (Sec 3.3 & 8.2).
- **Files Changed:**
  - `backend/src/main/java/com/commercecore/domain/Order.java` & `Product.java` (added `@BatchSize(size = 50)` to `Order.items`, `Order.shipments`, and `Product.categories`).
  - `backend/src/main/java/com/commercecore/service/InventoryService.java` (injected `CacheService` and invalidated `"analytics:"` prefix on `adjustStock`, `internalReserve`, and `transferStock`).
  - `backend/src/main/java/com/commercecore/service/ProductService.java` (invalidated `"analytics:"` alongside `"products:"` on `addSku` & `updateSkuPrice`).
  - `backend/src/main/java/com/commercecore/service/AnalyticsService.java` (cached `getInventoryHealth` with 30-min TTL `"analytics:inventory_health:*"`).
- **Tests Added:** `EcommercePlatformIntegrationTest.cacheInvalidationBatchSizingAndEntityIndexesVerified` (verifies `@BatchSize(size = 50)`, entity `@Index` definitions, and immediate cache invalidation across `/analytics/inventory/health` after stock adjustment).
- **Results:**
  - `mvnw.cmd -B clean verify`: `Tests run: 29, Failures: 0, Errors: 0, Skipped: 1`, `jacoco:report` & `jacoco:check` (`84.6%` line coverage) passed.
  - `npm test --prefix frontend`: `7 passed (7)` (`839ms`).
  - `npm run build --prefix frontend`: `tsc && vite build` succeeded (`36.54s`).

---

## Gap 5 — Ops: JaCoCo 90% Coverage Gate, Dockerfiles, Compose Healthchecks & CI Workflow (`AUDIT_REPORT_JAVA.md` Ranked Gap #6 / Sec J)
- **Gap & Requirement:** CI/CD `90%+` coverage enforcement (`docs/ARCHITECTURE_JAVA.md` Sec 10.2), hardened container healthchecks & non-root execution, full `docker-compose.yml` service wiring, and PR image build checks (`AUDIT_REPORT_JAVA.md` Sec J, Ranked Gap #6).
- **Files Changed:**
  - `backend/pom.xml` (raised JaCoCo `0.8.12` `BUNDLE` `LINE` coverage minimum from `0.80` to **`0.90`** in `verify` phase).
  - `backend/Dockerfile` (added non-root `appuser:appgroup` and `HEALTHCHECK` against `/api/v1/health`).
  - `frontend/Dockerfile` (added `HEALTHCHECK` against Nginx port `80`).
  - `docker-compose.yml` (added `backend` `healthcheck`, `frontend` `service_healthy` dependency, and optional env passthroughs for `MFA_ENFORCED_ROLES`, `S3_BUCKET`, `AWS_REGION`, `STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`).
  - `.github/workflows/ci.yml` (runs `mvn -B clean verify` with JaCoCo + Testcontainers, uploads `jacoco-report` artifact, builds Docker images on PRs & pushes on `main`).
- **Tests Added:**
  - `BackendCoverageTest.java` (4 unit tests covering `GlobalExceptionHandler`, `CacheService` Redis/LRU paths, `AppProperties` MFA role matching, and `RlsDataSourceConfig` error fallback)
  - `JavaStackLibrariesTest.rlsDataSourceProxyAndRedisPrefixDeleteCovered` (PostgreSQL `DataSource` RLS proxy `set_config` & reset, `PaymentWebhookController` reconciliation events, `RedisCacheClient` scan deletion & fallback, `ObjectStorageService` path handling)
  - `EcommercePlatformIntegrationTest.vendorManagementProductEdgeCasesAndWebhookReconciliationVerified` (vendor creation/409, category tree/409, warehouse/409, `/auth/me`, `/audit-logs`, `/metrics/summary`, ETL trigger, CSV export, SKU duplicate/price-history, soft-delete)
- **Results:**
  - `mvnw.cmd -B clean verify`: `Tests run: 35, Failures: 0, Errors: 0, Skipped: 1` (`PostgresAndRabbitTestcontainersTest` skipped offline without Docker); **JaCoCo coverage: `3964/4372` lines (`90.67%`), `1013/1640` branches (`61.77%`), `20454/22802` instructions (`89.70%`)**, `jacoco:check` (`>= 90%`) passed (`43.932 s`).
  - `npm test --prefix frontend`: `Test Files 1 passed (1)`, `Tests 7 passed (7)` (`5.66s`).
  - `npm run build --prefix frontend`: `tsc && vite build` succeeded (`7.25s`).
- **External Config Boundary:** Live external SonarQube (`SONAR_TOKEN`), OWASP ZAP (`STAGING_BASE_URL`), K8s secrets (`STAGING_KUBECONFIG`/`PROD_KUBECONFIG`), and Docker daemon execution on local Windows (**needs external config**).
