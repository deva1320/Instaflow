# Kreactive Konect — Creator Follow-Gate Instagram Auto-DM Platform

Full-stack monorepo containing:
- **`FRONTENED/`**: Vite + React + TypeScript Creator Dashboard (`http://localhost:8443`)
- **`BACKENED/`**: Fastify + TypeScript + Prisma (PostgreSQL) + BullMQ (Redis) API & Follow-Gate Automation Workers (`http://localhost:4000`)

---

## Prerequisites
- **Node.js 22+** (`npm` 10+)
- **Docker** (PostgreSQL 16 & Redis 7 via `BACKENED/docker-compose.yml`)

---

## Local Development Setup

### 1. Start PostgreSQL & Redis
```powershell
cd BACKENED
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d
```

### 2. Install Dependencies, Run Migrations & Seed Demo Data
```powershell
# In BACKENED/
npm install
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
```

*(If developing schema changes locally, you can use `npx prisma migrate dev --name init` instead of `migrate deploy`.)*

### 3. Start Backend (`http://localhost:4000`)
```powershell
# In BACKENED/
npm run dev
```

Verify health:
```powershell
Invoke-RestMethod http://localhost:4000/health
```

### 4. Start Frontend (`http://localhost:8443`)
Open a second terminal:
```powershell
cd FRONTENED
npm install
npm run dev
```

Ensure `FRONTENED/.env.local` contains:
```env
VITE_API_URL=http://localhost:4000
```

---

## Demo Login Credentials (from `npx prisma db seed`)
- **Email:** `alex@instaflow.dev`
- **Password:** `InstaflowDemo123!`

---

## Useful Commands

### Backend (`BACKENED/`)
- `npm run typecheck` — Run `tsc --noEmit`
- `npm run build` — Compile TypeScript to `dist/`
- `npm test` — Run Vitest unit & route tests
- `npm run db:cleanup` — Manually run the DailyAnalytics rollup + 7-day `MessageLog` purge job

### Frontend (`FRONTENED/`)
- `npx tsc --noEmit` — Type-check frontend TypeScript
- `npm run build` — Build production bundle

