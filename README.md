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

---

## Production Deployment

### Deployment Files
- `docker-compose.prod.yml` — Full-stack production stack (`postgres`, `redis`, `backend`, `frontend`)
- `BACKENED/Dockerfile` & `BACKENED/.dockerignore` — Multi-stage Node 22 production image (`npx prisma migrate deploy && node dist/server.js`)
- `FRONTENED/Dockerfile`, `FRONTENED/nginx.conf`, & `FRONTENED/.dockerignore` — Multi-stage Nginx static SPA image
- `render.yaml` — Render Blueprint for API, Static Web, PostgreSQL, and Redis
- `FRONTENED/vercel.json` — Vercel SPA rewrite config when hosting the frontend on Vercel

### Option A: Full-Stack Docker Compose
1. Configure `BACKENED/.env` with production values (`JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_BASE_URL`, `FRONTEND_URL`, `CORS_ORIGINS`, `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI`, `META_WEBHOOK_VERIFY_TOKEN`, and S3/R2 env vars if using object storage).
2. Build and start all services from the project root:
```powershell
$env:VITE_API_URL = "https://api.yourdomain.com"
docker compose -f docker-compose.prod.yml up -d --build
```

### Option B: Render (Backend + DB + Redis) & Vercel (Frontend)
1. **Backend (`BACKENED/`):** Deploy with `render.yaml` (or set Root Directory to `BACKENED`, Build Command `npm ci && npx prisma generate && npm run build`, Start Command `npm run start:prod`, Health Check `/health`).
2. **Frontend (`FRONTENED/`):** Import `FRONTENED/` in Vercel (`FRONTENED/vercel.json` handles SPA routing) and set `VITE_API_URL` to your deployed backend URL.
3. **Meta App Settings:** Update your Meta OAuth Redirect URI to `https://<your-api-domain>/api/instagram/callback` and Webhook Callback URL to `https://<your-api-domain>/api/webhooks/instagram`.

