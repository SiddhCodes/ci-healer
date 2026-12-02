# Production Deployment Guide — CI-Healer

This blueprint deploys **CI-Healer** across:
- **Vercel**: React + Vite + RTK Query SPA (`apps/dashboard`)
- **Render**: Express Webhook/OAuth API (`ci-healer-api` via `Dockerfile.webhook`) and BullMQ Worker (`ci-healer-worker` via `Dockerfile.worker`)
- **MongoDB Atlas**: Multi-tenant database (`User`, `Installation`, `WorkflowRunRecord`/`DiagnosisRun`, `DiagnosisReport`)
- **Upstash or Aiven Valkey/Redis**: BullMQ job queue, SHA deduplication, GitHub installation token cache, and SSE Pub/Sub

---

## Step 1: Provision MongoDB Atlas & Redis / Valkey

1. **MongoDB Atlas**
   - Create an M0/M10 cluster and create a database user with read/write access to the `ci_healer` database.
   - Allow network access from Render's outbound IPs (or configure VPC peering / `0.0.0.0/0` for starter tiers).
   - Copy the SRV connection string:
     ```text
     mongodb+srv://<user>:<password>@<cluster>.mongodb.net/ci_healer?retryWrites=true&w=majority
     ```

2. **Aiven Valkey or Upstash Redis**
   - Provision a Redis/Valkey instance (Note: BullMQ requires `maxmemory-policy noeviction`—enable `noeviction` in Aiven/Upstash settings).
   - Copy the TLS connection URL (`rediss://...`):
     ```text
     rediss://default:<password>@<host>:<port>
     ```

---

## Step 2: Deploy Backend Services to Render (`render.yaml`)

1. Push your repository to GitHub.
2. In Render, click **New → Blueprint**, select your repository, and Render will detect `render.yaml` (`ci-healer-api` and `ci-healer-worker`).
3. Populate the `ci-healer-shared-env` environment group (leave placeholder values ready to update after Vercel/Render URLs are assigned):
   - `NODE_ENV=production`
   - `MONGODB_URI` (from Step 1)
   - `REDIS_URL` (from Step 1)
   - `ENCRYPTION_SECRET` (generate with `openssl rand -hex 32`)
   - `JWT_SECRET` (generate with `openssl rand -hex 32`)
   - `GEMINI_API_KEY` (default platform Gemini key for free-tier users)
   - GitHub credentials (from Step 4 below)
4. Verify `ci-healer-api` passes its `/health` check (`200 { "status": "ok", "checks": { "redis": { "ok": true }, "mongodb": { "ok": true } } }`).
5. Note your Render API URL, e.g. `https://ci-healer-api.onrender.com`.

---

## Step 3: Deploy Dashboard SPA to Vercel

1. In Vercel, import the same GitHub repository and set:
   - **Root Directory**: `apps/dashboard`
   - **Framework Preset**: `Vite`
   - **Build Command**: `pnpm --filter @ci-healer/shared build && pnpm build` (or run from monorepo root: `pnpm --filter @ci-healer/dashboard... build`)
   - **Output Directory**: `dist`
2. Add Environment Variables in Vercel:
   - `VITE_API_URL=https://ci-healer-api.onrender.com`
   - `VITE_GITHUB_APP_SLUG=<your-github-app-slug>`
3. Deploy and note your Vercel URL, e.g. `https://ci-healer.vercel.app`.
4. `apps/dashboard/vercel.json` rewrites `/(.*)` → `/index.html` so React Router routes (`/dashboard`, `/settings`) never 404 on hard reload.
5. Update `FRONTEND_URL=https://ci-healer.vercel.app` in Render's `ci-healer-shared-env` so strict CORS (`credentials: true`) and `SameSite=None; Secure` cookies work across domains.

---

## Step 4: Configure & Publish the GitHub App

1. Open **GitHub → Settings → Developer settings → GitHub Apps → Your CI-Healer App**.
2. Set **Homepage URL** to `https://ci-healer.vercel.app`.
3. Set **Callback URL** (User authorization) to:
   ```text
   https://ci-healer-api.onrender.com/api/auth/github/callback
   ```
4. Set **Webhook URL** to:
   ```text
   https://ci-healer-api.onrender.com/api/webhooks/github
   ```
5. Confirm **Repository Permissions**:
   - **Actions**: Read-only
   - **Checks**: Read-only
   - **Contents**: Read & write
   - **Pull requests**: Read & write
   - **Metadata**: Read-only
6. Confirm **Subscribed Events**:
   - `workflow_run`
   - `installation`
   - `installation_repositories`
7. Under **Advanced → Make public**, switch the GitHub App visibility from **Private** to **Public** so any GitHub user or organization can install it via `https://github.com/apps/<slug>/installations/new`.
8. Copy `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, and `GITHUB_PRIVATE_KEY` (single-line with `\n` escapes) into Render's `ci-healer-shared-env`, and set `GITHUB_CALLBACK_URL=https://ci-healer-api.onrender.com/api/auth/github/callback`.

---

## Step 5: End-to-End Verification on a Live Test Repository

1. Open `https://ci-healer.vercel.app` and click **Install on GitHub** to install the app on a sandbox repository.
2. Click **Sign in with GitHub** and verify you are redirected to `/dashboard` with your installed repository listed in the repo switcher.
3. Push a deliberate TypeScript or test failure on a branch in the test repository and open a Pull Request.
4. Watch the live SSE feed on `/dashboard` transition in real time:
   `queued` → `processing` → `diagnosed` → `pr_opened` (or `completed`).
5. Confirm:
   - An idempotent diagnostic comment (`<!-- ci-healer-run:<id> -->`) appears on the PR.
   - For high-confidence source fixes (`confidenceScore >= 0.85`, `isAutoFixable === true`), a Draft Fix PR (`ci-healer/fix-...`) is opened and linked in the comment.
   - Render logs emit redacted JSON (`[REDACTED_GITHUB_TOKEN]`, `[REDACTED_JWT]`, `[REDACTED_GEMINI_KEY]`) with no plaintext secrets exposed.
