# Gap Closure & Remediation Log

Log of all `Partial` and `Not Implemented` items from [AUDIT_REPORT_JAVA.md](./AUDIT_REPORT_JAVA.md) closed in code (or explicitly documented as **needs external config**), following strict Java 21 / Spring Boot 3.4 / JPA / PostgreSQL / Maven stack rules.

---

## Pre-Log Completed Baseline Fixes (Prior to Iterative Loop)
- **Concurrent Stock Reservation & Inter-Warehouse Transfer Destination RBAC (`Partial -> Implemented`)**
  - **Requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 4.2 & 5.2.2 (prevent concurrent overselling and restrict `WAREHOUSE_MANAGER` transfers to assigned warehouses).
  - **Files Changed:** `InventoryLevelRepository.java` (`@Lock(LockModeType.PESSIMISTIC_WRITE)`), `InventoryService.java` (sorted warehouse lock acquisition + `rbacGuard.enforceWarehouseScope(user, toWarehouseId)`), `EcommercePlatformIntegrationTest.java` (`concurrentInventoryReservePreventsOversellingAndTransferRbacEnforced`).
  - **Results:** `15` backend integration tests + `7` frontend tests passed; live 10-thread concurrency probe produced exact `okCount=3, badCount=7, afterRes=15`, transfer to unassigned warehouse returned `403`.
- **Official Java Stack Libraries Integration (`RedisRespClient -> Spring Data Redis`, `Spring AMQP`, `AWS SDK S3 v2`, `Testcontainers`, `JaCoCo 0.8.12`)**
  - **Requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 6.1, Sec 6.3, Sec 8.1, Sec 10.2.
  - **Files Changed:** `backend/pom.xml`, `RedisCacheClient.java` (replaced custom TCP `RedisRespClient`), `CacheService.java`, `SecurityFilters.java`, `AmqpMessagingConfig.java`, `DomainEventBus.java`, `OrderEventAsyncSubscriber.java`, `ObjectStorageService.java`, `AuditController.java`, `docker-compose.yml`, `JavaStackLibrariesTest.java`, `PostgresAndRabbitTestcontainersTest.java`.
  - **Results:** `18` backend tests passed (`1` Testcontainers test skipped offline without Docker), JaCoCo measured `82.33%` line coverage with `80%` gate passing.

---

## Gap 1 — Security: Typed `@Valid` Jakarta Bean Validation DTOs (`AUDIT_REPORT_JAVA.md` Ranked Gap #5 / Sec F)
- **Gap & Requirement:** `Input Validation & XSS Filtering` was **Partial** (`AUDIT_REPORT_JAVA.md` Sec F, Ranked Gap #5) because controllers accepted untyped `Map<String, Object>` / `Map<String, String>` payloads instead of typed `@Valid` Jakarta Bean Validation schemas (`docs/ARCHITECTURE_JAVA.md` Sec 5.1, Sec 5.3, Sec 11.2 #10).
- **Files Changed:**
  - Created `backend/src/main/java/com/commercecore/dto/AuthDtos.java`, `ProductDtos.java`, `InventoryDtos.java`, `OrderDtos.java`, `VendorDtos.java` with `@NotBlank`, `@NotNull`, `@NotEmpty`, `@Email`, `@Size`, `@DecimalMin`, `@Min`, `@AssertTrue`, and nested `@Valid` annotations.
  - Updated `AuthController.java`, `ProductController.java`, `InventoryController.java`, `OrderController.java`, `VendorController.java` to bind `@Valid @RequestBody` DTO records.
  - Updated `GlobalExceptionHandler.java` with `ConstraintViolationException` handling returning `400 VALIDATION_ERROR`.
- **Tests Added:** `EcommercePlatformIntegrationTest.beanValidationDtosRejectInvalidPayloadsWithFieldDetails` (verifies `400 VALIDATION_ERROR` + `error.details` on invalid login email, negative product price, invalid nested order item quantity `0`, and blank/zero reserve payload).
- **Results:**
  - `mvnw.cmd -B test`: `Tests run: 20, Failures: 0, Errors: 0, Skipped: 1` (`PostgresAndRabbitTestcontainersTest` skipped without Docker).
  - `npm test --prefix frontend`: `Test Files 1 passed (1)`, `Tests 7 passed (7)`.
  - `npm run build --prefix frontend`: `tsc && vite build` succeeded (`20.96s`).
