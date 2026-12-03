# CI-Healer — Autonomous CI Failure Debugger & Self-Healing Draft PR SaaS

![CI](https://github.com/SiddhCodes/ci-healer/actions/workflows/ci.yml/badge.svg)

CI-Healer is a multi-tenant TypeScript monorepo built with **pnpm** and **Turborepo**. It listens to GitHub Actions `workflow_run` failure webhooks, deduplicates parallel matrix jobs in Redis, slices raw CI logs down to exact stack traces, diagnoses root causes with **Google Gemini (`gemini-2.5-flash`)**, posts diagnostic comments, opens guardrail-checked **Draft Fix PRs**, and streams live progress to a **React + Vite + RTK Query** dashboard via Server-Sent Events (SSE).

## Architecture

```text
GitHub Actions Failure ──▶ webhook-server (Express 5 + HMAC + SHA Dedup)
                                │                      │
                       BullMQ (Redis)          SSE /api/events/stream
                                │                      ▲
                                ▼                      │ Redis Pub/Sub
                             worker                    │
                  ┌─────────────┴──────────────┐       │
                  ▼                            ▼       │
         Context & .ci-healer.yml     Gemini 2.5 Flash ┘
                  │                            │
                  └──────▶ Source-Only Guardrails ──▶ Draft Fix PR & Comment
```

### Monorepo Layout

```text
ci-healer/
├── apps/
│   ├── dashboard/           # React 19 + Vite + Tailwind + Redux Toolkit / RTK Query SPA
│   │   └── src/
│   │       ├── components/  # layout/, landing/, dashboard/, ui/
│   │       ├── hooks/       # useEventStream, useKeyboardShortcut
│   │       ├── pages/       # LandingPage, DashboardPage, SettingsPage
│   │       └── store/       # baseApi, authApi, runsApi, installationsApi, settingsApi, telemetrySlice
│   ├── webhook-server/      # Express 5 API, GitHub OAuth, Webhooks, SSE stream
│   │   └── src/
│   │       ├── routes/      # auth, webhooks, runs, installations, settings, events
│   │       ├── services/    # authStore, githubOAuth, installationStore, runsStore, eventsBroker
│   │       └── middleware/  # requireAuth (JWT), validateRequest (Zod), errorHandler
│   └── worker/              # BullMQ diagnosis worker + guardrails + PR publisher
│       └── src/
│           ├── processors/  # diagnosis.processor
│           └── services/    # contextService, patchService, quota, repoConfig, guardrails, telemetryPublisher
├── packages/
│   ├── shared/              # Zod contracts (schemas/) and secret log redaction (redact.ts)
│   ├── db/                  # Mongoose models (models/) + stale run repository (repositories/) + AES-256-GCM crypto
│   └── core/                # GitHub App client, log sanitizer, stack extractor, Gemini engine, Draft PR creator
├── Dockerfile.webhook       # Multi-stage production image for webhook-server
├── Dockerfile.worker        # Multi-stage production image for worker
└── render.yaml              # Render Blueprint (ci-healer-api + ci-healer-worker)
```

## Prerequisites

- **Node.js** `>= 22` (`22 LTS` in Dockerfiles and GitHub Actions CI)
- **pnpm** `>= 9`
- **Docker** (for local MongoDB 7 and Redis 7)
- A **GitHub App** with **OAuth** enabled and permissions:
  - **Actions**: Read-only
  - **Checks**: Read-only
  - **Contents**: Read & write
  - **Pull requests**: Read & write
  - **Metadata**: Read-only
  - Subscribe to **`workflow_run`**, **`installation`**, and **`installation_repositories`** events
- A **Google Gemini API key** (`GEMINI_API_KEY`)

## Local Development Setup

1. Start local MongoDB & Redis:

```bash
docker compose up -d mongodb redis
```

2. Configure environment variables using `.env.example` (plus per-app `.env.example` files in `apps/dashboard`, `apps/webhook-server`, and `apps/worker`):

```bash
cp .env.example .env
```

3. Install dependencies, build all workspace packages, and start dev servers:

```bash
pnpm install
pnpm build
pnpm dev
```

4. Expose `http://localhost:3000/api/webhooks/github` during local testing (`smee-client` or `cloudflared`):

```bash
npx smee-client --url https://smee.io/<your-channel> --target http://localhost:3000/api/webhooks/github
```

Open the dashboard at [http://localhost:3001](http://localhost:3001).

## Production Deployment

- **Frontend (`apps/dashboard`)**: Deploy to Vercel using `apps/dashboard/vercel.json` (SPA fallback rewrite to `/index.html`) with `VITE_API_URL` and `VITE_GITHUB_APP_SLUG` set.
- **Backend & Worker (`apps/webhook-server` + `apps/worker`)**: Deploy via `render.yaml` using `Dockerfile.webhook` (`/health` check) and `Dockerfile.worker`, connected to **MongoDB Atlas** and **Redis/Valkey**.

## Architecture & Design Notes

- **Billing / Plan Tiers:** Plan-level quota enforcement (`free`: 20/month, `pro`: 500/month, `byok`: unlimited) is implemented in the backend (`PLAN_MONTHLY_QUOTAS` in `packages/db/src/models/user.ts` and `apps/worker/src/services/quota.ts`), while `"pro"` plan assignment is currently manual (no Stripe billing/webhook integration yet).
- **SSE Authentication (`EventSource`):** Live status streaming (`GET /api/events/stream`) relies on `HttpOnly` session cookies (`ci_healer_session` with `EventSource(..., { withCredentials: true })`) because the browser `EventSource` API does not natively support custom `Authorization` headers.
- **Worker Health Server:** `apps/worker` binds a lightweight HTTP `GET /health` endpoint on `PORT || 4001` reporting worker uptime and Redis health for local/ops monitoring and optional Render Web Service deployments (`type: web` with `healthCheckPath: /health`). In `render.yaml`, `ci-healer-worker` is configured as a Render Background Worker (`type: worker`, `plan: starter`) with `PORT=4001`.

## Known Limitations & Scaling Roadmap

- **BYOK Plan Restoration:** Removing a Bring-Your-Own-Key (BYOK) credential currently resets the user's plan to `free` rather than restoring their prior subscription tier (`previousPlan` field needed).
- **Commit Comment Deduplication on Retries:** When `prNumber === null` (push-triggered workflow failures), BullMQ job retries can post duplicate commit comments because HTML deduplication markers are currently scoped to PR comments.
- **In-Memory Stats Aggregation:** `computeAggregatedStats` currently loads run IDs into memory; at 100k+ runs, this should be migrated to a MongoDB `$group` / `$facet` aggregation pipeline.
- **Month-Boundary Quota Rollback Edge Case:** If a diagnosis starts near UTC month-end and fails after the monthly window rolls over, quota rollback may decrement the new month's counter rather than the original billing window.
- **Duplicate Stats Aggregation on Dashboard Load:** `DashboardPage` queries both `/api/stats` and `/api/runs`, and `listRuns()` currently invokes `computeAggregatedStats()` internally as well.
- **Dashboard `failureCategory` Filter UI:** The backend `GET /api/runs` endpoint supports `failureCategory` filtering, though the dashboard UI currently filters by repository, status, and text search.
- **Pre-Flight Quota Concurrency Window:** `checkTenantPolicyAndQuota()` performs a read-only check before Gemini execution while `consumeTenantQuota()` charges atomically post-diagnosis, allowing concurrent burst jobs near a limit to call Gemini even though only valid quota units are charged.
- **Patch Diff Scope:** `applyUniquePatch()` modifies existing files (`100644` blob mode) via exact substring matching and does not create new files or parse non-JS/TS stack traces.

## Verification Commands

```bash
pnpm -r typecheck
pnpm -r lint
pnpm -r test
pnpm -r build
```
