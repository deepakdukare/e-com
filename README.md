# CommerceCore — Multi-Vendor E-Commerce & Inventory Management Platform

Implementation of the architecture defined in [ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md](./ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md).

## Architecture Overview

- **Backend (`backend/`)**: Java 21 + Spring Boot 3.4 + Spring Data JPA + Spring Security + WebSocket + JJWT + BCrypt + AES-256-GCM PII encryption + Prometheus `/metrics` + H2 (PostgreSQL compatibility mode for zero-dependency local dev) & PostgreSQL 15 + RLS/Partitioning SQL (`prod` profile).
- **Frontend (`frontend/`)**: React 18 + TypeScript + Vite + Redux Toolkit + Tailwind CSS + Recharts + React Hook Form.
- **Infrastructure (`infra/`, `docker-compose.yml`, `.github/workflows/ci.yml`)**: Docker multi-stage JDK 21 builds, PostgreSQL 15 + Redis 7 Compose stack, Kubernetes Deployment & HPA, and GitHub Actions CI.

## Quick Start (Local Development)

1. **Start the Java Spring Boot Backend** (auto-seeds multi-vendor demo data on first boot):
   ```bash
   cd backend
   ./mvnw.cmd spring-boot:run
   ```
   API runs at `http://localhost:4000/api/v1` and WebSocket at `ws://localhost:4000/ws`.

2. **Start the Frontend Console**:
   ```bash
   npm run dev:frontend
   ```
   Dashboard runs at `http://localhost:5173`.

## Demo Accounts (Password: `Password123!`)

| Role | Email | Scope |
|------|-------|-------|
| `ADMIN` | `admin@platform.io` | System-wide access across all vendors |
| `VENDOR_OWNER` | `owner@apexelectronics.io` | Full catalog, pricing, inventory & orders for Apex Electronics |
| `VENDOR_MANAGER` | `manager@apexelectronics.io` | Orders & analytics (no SKU price modifications) |
| `WAREHOUSE_MANAGER` | `warehouse@apexelectronics.io` | Inventory & shipping scoped to `wh_apex_east` (`EWR-01`) |
| `VENDOR_OWNER` | `owner@nordichome.io` | Isolated tenant: Nordic Home & Living |
| `CUSTOMER` | `customer@shopper.io` | Self-service storefront orders & tracking |

## Verification & Testing

```bash
npm test
npm run build
```
