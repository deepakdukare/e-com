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
