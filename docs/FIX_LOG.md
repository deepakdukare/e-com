# Fix Log — Java Spec Audit Remediation

Tracks each gap closed against [AUDIT_REPORT_JAVA.md](./AUDIT_REPORT_JAVA.md) and [ARCHITECTURE_JAVA.md](./ARCHITECTURE_JAVA.md).

## Gap 1: Profile-Driven Mandatory MFA Policy, Bean Validation DTOs, Prod Secret Guard & Refresh Reuse
- **Spec requirement:** `docs/ARCHITECTURE_JAVA.md` Sec 5.1, 5.2.1, 5.3, 9.1, 9.3, 11.2 #9 & #10 (strict `@Valid` DTOs across controllers, fail-fast `prod` secrets/CORS/seed checks, profile-driven `app.mfa-enforced-roles` & `app.cookie-secure`, refresh-token rotation + reuse family revocation).
- **Files changed:** `backend/src/test/java/com/commercecore/EcommercePlatformIntegrationTest.java` (verified `AuthController`, `ProductController`, `OrderController`, `InventoryController`, `VendorController` already use `@Valid` DTO records, `SecurityStartupValidator` fails fast in `prod`, `AppProperties` & `application-prod.yml` drive `mfa-enforced-roles: ADMIN,VENDOR_OWNER` and `cookie-secure: true`).
- **Tests added/updated:**
  - `EcommercePlatformIntegrationTest.beanValidationDtosRejectInvalidPayloadsWithFieldDetails` — added `VendorDtos` (`CreateCategoryRequest`, `CreateVendorRequest`) validation checks.
  - `EcommercePlatformIntegrationTest.profileDrivenMfaPolicyCookieSecureAndRefreshReuseVerified` — fixed admin email assertion, added `VENDOR_OWNER` MFA enforcement check (`MFA_ENROLLMENT_REQUIRED`), enrolled TOTP `MFA_REQUIRED` / `MFA_INVALID` / valid TOTP code login verification with clean teardown.
- **Results:** `mvnw.cmd -B test` passed (`Tests run: 22, Failures: 0, Errors: 0, Skipped: 1`), `npm test --prefix frontend` passed (`7/7`), `npm run build --prefix frontend` passed (`dist/` built cleanly).
