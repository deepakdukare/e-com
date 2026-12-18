# CommerceCore — Multi-Vendor E-Commerce & Inventory Management Platform

Implementation of the architecture defined in [ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md](./ECOMMERCE_INVENTORY_PLATFORM_TECHNICAL_DOCUMENTATION.md).

## Architecture Overview

- **Backend (`backend/`)**: Node.js + Express + TypeScript + Zod + JWT + Prisma (PostgreSQL 15 schema + RLS SQL) + built-in zero-dependency SQLite local store (`node:sqlite`) + Redis cache with in-memory fallback + Event-driven domain event bus.
- **Frontend (`frontend/`)**: React 18 + TypeScript + Vite + Redux Toolkit + Tailwind CSS + Recharts + React Hook Form.
- **Infrastructure (`infra/`, `docker-compose.yml`, `.github/workflows/ci.yml`)**: Docker multi-stage builds, PostgreSQL 15 + Redis 7 Compose stack, Kubernetes Deployment & HPA, and GitHub Actions CI.

## Quick Start (Local Development)

1. **Install dependencies**
   ```bash
   npm run install:all
   ```

2. **Start the Backend API** (seeds realistic multi-vendor demo data automatically on first boot):
   ```bash
   npm run dev:backend
   ```
   API runs at `http://localhost:4000/api/v1`.

3. **Start the Frontend Console**:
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

## Verification & Testing

```bash
npm test
npm run build
```
