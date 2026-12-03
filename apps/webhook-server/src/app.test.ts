import { decryptSecret } from "@ci-healer/db";
import { sign } from "@octokit/webhooks-methods";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  createApp,
  type DiagnosisQueue,
  type WebhookAppDependencies,
} from "./app.js";
import type { AuthStore } from "./services/authStore.js";
import type { EventStreamBroker } from "./services/eventsBroker.js";
import {
  createGitHubOAuthClient,
  type GitHubOAuthClient,
} from "./services/githubOAuth.js";
import type { InstallationStore } from "./services/installationStore.js";
import {
  SESSION_COOKIE_NAME,
  createMongoJwtAuthResolver,
  signAuthToken,
  type InstallationIdsCache,
} from "./middleware/requireAuth.js";
import type { RunsStore } from "./services/runsStore.js";

const WEBHOOK_SECRET = "test-webhook-secret-12345";
const JWT_SECRET = "test-jwt-secret-12345";

function buildWorkflowRunPayload(overrides?: {
  action?: string;
  conclusion?: string | null;
  status?: string;
  runAttempt?: number;
  prNumber?: number;
  headBranch?: string;
  sender?: { login: string; type: string };
}) {
  return {
    action: overrides?.action ?? "completed",
    installation: {
      id: 98765,
    },
    sender: overrides?.sender ?? {
      login: "octocat",
      type: "User",
    },
    repository: {
      id: 424242,
      name: "ci-healer",
      full_name: "acme/ci-healer",
      owner: {
        login: "acme",
      },
    },
    workflow_run: {
      id: 11223344,
      name: "CI Build & Test",
      run_attempt: overrides?.runAttempt ?? 2,
      head_sha: "abc123def456",
      head_branch: overrides?.headBranch ?? "feat/phase-1",
      status: overrides?.status ?? "completed",
      conclusion:
        overrides && "conclusion" in overrides
          ? overrides.conclusion
          : "failure",
      html_url: "https://github.com/acme/ci-healer/actions/runs/11223344",
      pull_requests:
        overrides?.prNumber !== undefined
          ? [{ number: overrides.prNumber }]
          : [{ number: 17 }],
    },
  };
}

function createTestContext(overrides: Partial<WebhookAppDependencies> = {}) {
  const addMock = vi.fn<DiagnosisQueue["add"]>().mockResolvedValue({ id: "job" });
  const checkRedisHealth = vi.fn().mockResolvedValue({ ok: true });
  const checkMongoHealth = vi.fn().mockResolvedValue({ ok: true });

  const app = createApp({
    webhookSecret: WEBHOOK_SECRET,
    queue: { add: addMock },
    checkRedisHealth,
    checkMongoHealth,
    ...overrides,
  });

  return { app, addMock, checkRedisHealth, checkMongoHealth };
}

describe("POST /api/webhooks/github", () => {
  it("enqueues a deduplicated BullMQ job and returns 202 for valid HMAC signature on failed workflow_run", async () => {
    const acquireShaDedup = vi.fn().mockResolvedValue(true);
    const { app, addMock } = createTestContext({ acquireShaDedup });
    const payload = buildWorkflowRunPayload();
    const rawBody = JSON.stringify(payload);
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      status: "queued",
      jobId: "424242-11223344-2",
    });

    expect(acquireShaDedup).toHaveBeenCalledWith("acme/ci-healer", "abc123def456");
    expect(addMock).toHaveBeenCalledTimes(1);
    expect(addMock).toHaveBeenCalledWith(
      "ci-diagnosis",
      {
        installationId: 98765,
        repoOwner: "acme",
        repoName: "ci-healer",
        repoFullName: "acme/ci-healer",
        workflowRunId: 11223344,
        workflowName: "CI Build & Test",
        runAttempt: 2,
        headSha: "abc123def456",
        headBranch: "feat/phase-1",
        prNumber: 17,
        htmlUrl: "https://github.com/acme/ci-healer/actions/runs/11223344",
      },
      {
        jobId: "424242-11223344-2",
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 2000,
        },
        removeOnComplete: {
          count: 200,
          age: 24 * 3600,
        },
        removeOnFail: {
          count: 500,
          age: 7 * 24 * 3600,
        },
      },
    );
  });

  it("drops ci-healer fix branches with bot_branch_verification and bot senders with bot_branch", async () => {
    const acquireShaDedup = vi.fn();
    const { app, addMock } = createTestContext({ acquireShaDedup });

    const branchPayload = buildWorkflowRunPayload({
      headBranch: "ci-healer/fix-11223344-attempt-1",
    });
    const branchBody = JSON.stringify(branchPayload);
    const branchSig = await sign(WEBHOOK_SECRET, branchBody);

    const branchRes = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", branchSig)
      .send(branchBody);

    expect(branchRes.status).toBe(200);
    expect(branchRes.body).toEqual({ ignored: "bot_branch_verification" });

    const botPayload = buildWorkflowRunPayload({
      sender: { login: "ci-healer[bot]", type: "Bot" },
    });
    const botBody = JSON.stringify(botPayload);
    const botSig = await sign(WEBHOOK_SECRET, botBody);

    const botRes = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", botSig)
      .send(botBody);

    expect(botRes.status).toBe(200);
    expect(botRes.body).toEqual({ ignored: "bot_branch" });
    expect(acquireShaDedup).not.toHaveBeenCalled();
    expect(addMock).not.toHaveBeenCalled();
  });

  it("deduplicates parallel matrix failures on the same SHA via Redis SETNX", async () => {
    const acquireShaDedup = vi.fn().mockResolvedValue(false);
    const { app, addMock } = createTestContext({ acquireShaDedup });
    const rawBody = JSON.stringify(buildWorkflowRunPayload());
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(200);
    expect(response.body.ignored).toBe("duplicate_sha");
    expect(addMock).not.toHaveBeenCalled();
  });

  it("syncs installation and installation_repositories lifecycle webhooks", async () => {
    const handleInstallationEvent = vi.fn().mockResolvedValue(undefined);
    const handleInstallationReposEvent = vi.fn().mockResolvedValue(undefined);
    const installationStore: InstallationStore = {
      handleInstallationEvent,
      handleInstallationReposEvent,
      listByInstallationIds: vi.fn(),
      updateSettings: vi.fn(),
    };

    const { app } = createTestContext({ installationStore });

    const installBody = JSON.stringify({
      action: "created",
      installation: {
        id: 98765,
        account: { id: 101, login: "acme", type: "Organization" },
        repository_selection: "selected",
      },
      repositories: [{ id: 1, full_name: "acme/ci-healer", private: true }],
    });
    const installSig = await sign(WEBHOOK_SECRET, installBody);

    const installRes = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "installation")
      .set("X-Hub-Signature-256", installSig)
      .send(installBody);

    expect(installRes.status).toBe(200);
    expect(handleInstallationEvent).toHaveBeenCalledTimes(1);

    const reposBody = JSON.stringify({
      action: "added",
      installation: { id: 98765 },
      repositories_added: [{ id: 2, full_name: "acme/web", private: false }],
      repositories_removed: [],
    });
    const reposSig = await sign(WEBHOOK_SECRET, reposBody);

    const reposRes = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "installation_repositories")
      .set("X-Hub-Signature-256", reposSig)
      .send(reposBody);

    expect(reposRes.status).toBe(200);
    expect(handleInstallationReposEvent).toHaveBeenCalledTimes(1);
  });

  it("returns 400 instead of 500 when workflow_run job payload fails CiDiagnosisJobSchema", async () => {
    const { app, addMock } = createTestContext();
    const badJobPayload = buildWorkflowRunPayload();
    // Empty head_branch is allowed, but empty repo name triggers CiDiagnosisJobSchema failure after WebhookWorkflowRunSchema if bypassed;
    // here whitespace/invalid html_url fails schema validation cleanly with 400.
    badJobPayload.workflow_run.html_url = "not-a-valid-url";
    const rawBody = JSON.stringify(badJobPayload);
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(400);
    expect(addMock).not.toHaveBeenCalled();
  });

  it("rejects requests with an invalid HMAC signature with 401", async () => {
    const { app, addMock } = createTestContext();
    const payload = buildWorkflowRunPayload();
    const rawBody = JSON.stringify(payload);
    const wrongSignature = await sign("wrong-secret", rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", wrongSignature)
      .send(rawBody);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Invalid webhook signature" });
    expect(addMock).not.toHaveBeenCalled();
  });

  it("rejects requests missing X-Hub-Signature-256 header with 401", async () => {
    const { app, addMock } = createTestContext();
    const rawBody = JSON.stringify(buildWorkflowRunPayload());

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .send(rawBody);

    expect(response.status).toBe(401);
    expect(addMock).not.toHaveBeenCalled();
  });

  it('ignores workflow_run with conclusion: "success" and returns 200', async () => {
    const { app, addMock } = createTestContext();
    const payload = buildWorkflowRunPayload({ conclusion: "success" });
    const rawBody = JSON.stringify(payload);
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ignored");
    expect(addMock).not.toHaveBeenCalled();
  });

  it('ignores workflow_run with action !== "completed" and returns 200', async () => {
    const { app, addMock } = createTestContext();
    const payload = buildWorkflowRunPayload({
      action: "requested",
      status: "queued",
      conclusion: null,
    });
    const rawBody = JSON.stringify(payload);
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "workflow_run")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ignored");
    expect(addMock).not.toHaveBeenCalled();
  });

  it("ignores unsupported GitHub event types with 200", async () => {
    const { app, addMock } = createTestContext();
    const rawBody = JSON.stringify({ zen: "Keep it logically awesome." });
    const signature = await sign(WEBHOOK_SECRET, rawBody);

    const response = await request(app)
      .post("/api/webhooks/github")
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "ping")
      .set("X-Hub-Signature-256", signature)
      .send(rawBody);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ignored");
    expect(addMock).not.toHaveBeenCalled();
  });
});

describe("GET /health", () => {
  it("returns 200 when Redis and MongoDB are healthy", async () => {
    const { app } = createTestContext();

    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      checks: {
        redis: { ok: true },
        mongodb: { ok: true },
      },
    });
  });

  it("returns 503 when Redis or MongoDB is unhealthy", async () => {
    const { app, checkRedisHealth } = createTestContext();
    checkRedisHealth.mockResolvedValueOnce({
      ok: false,
      error: "Connection refused",
    });

    const response = await request(app).get("/health");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "degraded",
      checks: {
        redis: { ok: false, error: "Connection refused" },
        mongodb: { ok: true },
      },
    });
  });
});

describe("Tenant Protected REST APIs", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const { app } = createTestContext();
    const res = await request(app).get("/api/runs");
    expect(res.status).toBe(401);
  });

  it("returns tenant-scoped runs, stats, installations, and Zod-validated settings updates", async () => {
    const token = signAuthToken(
      {
        userId: "user-1",
        githubId: "gh-101",
        username: "octocat",
        installationIds: [98765],
      },
      JWT_SECRET,
    );

    const listRuns = vi.fn().mockResolvedValue({
      runs: [
        {
          id: "656f0c1a2b3c4d5e6f7a8b9c",
          repoFullName: "acme/ci-healer",
          workflowRunId: 555666,
          workflowName: "CI",
          runAttempt: 1,
          headSha: "abc1234",
          headBranch: "main",
          prNumber: 42,
          htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
          status: "pr_opened",
          failureCategory: "type_error",
          rootCauseTitle: "Fix return type",
          confidenceScore: 0.94,
          isAutoFixable: true,
          latencyMs: 1200,
          draftPrNumber: 108,
          draftPrUrl: "https://github.com/acme/ci-healer/pull/108",
          createdAt: "2026-12-02T10:00:00.000Z",
          completedAt: "2026-12-02T10:00:05.000Z",
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      stats: {
        totalRunsAnalyzed: 1,
        meanLatencyMs: 1200,
        autoFixPrsOpened: 1,
        topFailureCategory: { category: "type_error", count: 1 },
        failureCategoryBreakdown: [{ category: "type_error", count: 1 }],
      },
    });
    const getRunById = vi.fn().mockResolvedValue({ kind: "not_found" });
    const getStats = vi.fn().mockResolvedValue({
      totalRunsAnalyzed: 10,
      meanLatencyMs: 1450,
      autoFixPrsOpened: 4,
      topFailureCategory: { category: "type_error", count: 6 },
      failureCategoryBreakdown: [{ category: "type_error", count: 6 }],
    });
    const runsStore: RunsStore = { listRuns, getRunById, getStats };

    const listByInstallationIds = vi.fn().mockResolvedValue([
      {
        installationId: 98765,
        accountLogin: "acme",
        accountType: "Organization",
        ownerGithubId: "gh-101",
        repositorySelection: "selected",
        repositories: [{ id: 1, fullName: "acme/ci-healer", private: true }],
        suspendedAt: null,
        settings: {
          autoDraftPr: true,
          protectedPaths: [".env*", "pnpm-lock.yaml"],
          allowedCategories: [],
        },
      },
    ]);
    const updateSettings = vi.fn().mockResolvedValue({
      installationId: 98765,
      accountLogin: "acme",
      accountType: "Organization",
      ownerGithubId: "gh-101",
      repositorySelection: "selected",
      repositories: [{ id: 1, fullName: "acme/ci-healer", private: true }],
      suspendedAt: null,
      settings: {
        autoDraftPr: false,
        protectedPaths: [".env*"],
        allowedCategories: ["type_error"],
      },
    });
    const installationStore: InstallationStore = {
      handleInstallationEvent: vi.fn(),
      handleInstallationReposEvent: vi.fn(),
      listByInstallationIds,
      updateSettings,
    };

    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;
    try {
      const { app } = createTestContext({ runsStore, installationStore });

      const runsRes = await request(app)
        .get("/api/runs?repoFullName=acme/ci-healer&failureCategory=type_error&status=pr_opened&search=return%20type&page=2&limit=10")
        .set("Authorization", `Bearer ${token}`);
      expect(runsRes.status).toBe(200);
      expect(listRuns).toHaveBeenCalledWith({
        installationIds: [98765],
        repoFullName: "acme/ci-healer",
        failureCategory: "type_error",
        status: "pr_opened",
        search: "return type",
        page: 2,
        limit: 10,
      });
      expect(runsRes.body.runs).toHaveLength(1);
      expect(runsRes.body.stats.autoFixPrsOpened).toBe(1);

      const instRes = await request(app)
        .get("/api/installations")
        .set("Authorization", `Bearer ${token}`);
      expect(instRes.status).toBe(200);
      expect(listByInstallationIds).toHaveBeenCalledWith([98765]);

      const forbiddenPatch = await request(app)
        .patch("/api/installations/11111/settings")
        .set("Authorization", `Bearer ${token}`)
        .send({ autoDraftPr: false });
      expect(forbiddenPatch.status).toBe(403);

      const badPatch = await request(app)
        .patch("/api/installations/98765/settings")
        .set("Authorization", `Bearer ${token}`)
        .send({});
      expect(badPatch.status).toBe(400);

      const okPatch = await request(app)
        .patch("/api/installations/98765/settings")
        .set("Authorization", `Bearer ${token}`)
        .send({
          autoDraftPr: false,
          protectedPaths: [".env*"],
          allowedCategories: ["type_error"],
        });
      expect(okPatch.status).toBe(200);
      expect(updateSettings).toHaveBeenCalledWith(98765, {
        autoDraftPr: false,
        protectedPaths: [".env*"],
        allowedCategories: ["type_error"],
      });

      const notFoundRes = await request(app)
        .get("/api/runs/656f0c1a2b3c4d5e6f7a8b9c")
        .set("Authorization", `Bearer ${token}`);
      expect(notFoundRes.status).toBe(404);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = prevSecret;
      }
    }
  });
});

describe("GitHub OAuth & BYOK Routes", () => {
  it("handles OAuth redirect, callback cookie session, /api/auth/me, BYOK encryption, and logout", async () => {
    const prevClientId = process.env.GITHUB_CLIENT_ID;
    const prevJwtSecret = process.env.JWT_SECRET;
    const prevEncSecret = process.env.ENCRYPTION_SECRET;

    process.env.GITHUB_CLIENT_ID = "gh-client-id-test";
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.ENCRYPTION_SECRET = "aes-256-gcm-test-encryption-secret";

    try {
      const githubOAuth: GitHubOAuthClient = {
        exchangeCodeForToken: vi.fn().mockResolvedValue("gho_user_token"),
        fetchUserAndInstallations: vi.fn().mockResolvedValue({
          user: {
            id: 101,
            login: "octocat",
            email: "octocat@example.com",
            avatar_url: "https://avatars.githubusercontent.com/u/101",
          },
          installations: [
            {
              id: 98765,
              account: { id: 101, login: "octocat", type: "User" },
              repository_selection: "all",
            },
          ],
        }),
      };

      const saveByokKey = vi
        .fn()
        .mockResolvedValue({ hasCustomKey: true, plan: "byok" });
      const removeByokKey = vi
        .fn()
        .mockResolvedValue({ hasCustomKey: false, plan: "free" });

      const authStore: AuthStore = {
        upsertUserAndLinkInstallations: vi.fn().mockResolvedValue({
          userId: "user-1",
          githubId: "101",
          username: "octocat",
          installationIds: [98765],
        }),
        getMe: vi.fn().mockResolvedValue({
          user: {
            id: "user-1",
            githubId: "101",
            username: "octocat",
            email: "octocat@example.com",
            avatarUrl: "https://avatars.githubusercontent.com/u/101",
            plan: "free",
            hasCustomKey: false,
            monthlyHealsUsed: 2,
            monthlyQuotaLimit: 20,
            quotaResetAt: "2027-01-01T00:00:00.000Z",
          },
          installations: [],
        }),
        saveByokKey,
        removeByokKey,
      };

      const validateGeminiKey = vi.fn().mockResolvedValue(undefined);

      const { app } = createTestContext({
        githubOAuth,
        authStore,
        validateGeminiKey,
        frontendUrl: "http://localhost:3001",
      });

      const authStart = await request(app).get("/api/auth/github");
      expect(authStart.status).toBe(302);
      const locationUrl = new URL(authStart.headers.location!);
      expect(locationUrl.origin).toBe("https://github.com");
      const state = locationUrl.searchParams.get("state");
      expect(state).toBeTruthy();

      const stateCookies = authStart.headers["set-cookie"] as unknown as string[];
      const callbackRes = await request(app)
        .get(`/api/auth/github/callback?code=abc-code&state=${state}`)
        .set("Cookie", stateCookies);

      expect(callbackRes.status).toBe(302);
      expect(callbackRes.headers.location).toBe(
        "http://localhost:3001/dashboard",
      );

      const sessionCookies = callbackRes.headers["set-cookie"] as unknown as string[];
      const sessionCookie = sessionCookies.find((c) =>
        c.startsWith(`${SESSION_COOKIE_NAME}=`),
      );
      expect(sessionCookie).toBeDefined();
      expect(sessionCookie).toContain("HttpOnly");
      expect(sessionCookie).toContain("SameSite=Lax");

      const token = signAuthToken(
        {
          userId: "user-1",
          githubId: "101",
          username: "octocat",
          installationIds: [98765],
        },
        JWT_SECRET,
      );

      const meRes = await request(app)
        .get("/api/auth/me")
        .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.username).toBe("octocat");

      const byokRes = await request(app)
        .put("/api/auth/byok")
        .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`)
        .send({ apiKey: "AIzaSyCustomUserKey12345" });

      expect(byokRes.status).toBe(200);
      expect(byokRes.body).toEqual({ hasCustomKey: true, plan: "byok" });
      expect(validateGeminiKey).toHaveBeenCalledWith("AIzaSyCustomUserKey12345");
      const savedCiphertext = saveByokKey.mock.calls[0]?.[1] as string;
      expect(
        decryptSecret(savedCiphertext, process.env.ENCRYPTION_SECRET),
      ).toBe("AIzaSyCustomUserKey12345");

      const deleteByokRes = await request(app)
        .delete("/api/auth/byok")
        .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);
      expect(deleteByokRes.status).toBe(200);
      expect(removeByokKey).toHaveBeenCalledWith("user-1");

      const logoutRes = await request(app).post("/api/auth/logout");
      expect(logoutRes.status).toBe(200);
    } finally {
      if (prevClientId === undefined) delete process.env.GITHUB_CLIENT_ID;
      else process.env.GITHUB_CLIENT_ID = prevClientId;
      if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwtSecret;
      if (prevEncSecret === undefined) delete process.env.ENCRYPTION_SECRET;
      else process.env.ENCRYPTION_SECRET = prevEncSecret;
    }
  });
});

describe("GET /api/events/stream (SSE)", () => {
  it("requires authentication and streams diagnosis.status events from Redis Pub/Sub broker", async () => {
    const prevJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;

    try {
      const subscribe = vi.fn(
        async (_ids: number[], onMessage: (rawJson: string) => void) => {
          setTimeout(() => {
            onMessage(
              JSON.stringify({
                type: "diagnosis.status",
                runRecordId: "run-1",
                installationId: 98765,
                stage: "pr_opened",
                status: "pr_opened",
              }),
            );
          }, 15);
          return async () => {};
        },
      );

      const eventsBroker: EventStreamBroker = { subscribe };
      const { app } = createTestContext({ eventsBroker });

      const unauthRes = await request(app).get("/api/events/stream");
      expect(unauthRes.status).toBe(401);

      const token = signAuthToken(
        {
          userId: "user-1",
          githubId: "101",
          username: "octocat",
          installationIds: [98765],
        },
        JWT_SECRET,
      );

      const server = app.listen(0);
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;

      try {
        const controller = new AbortController();
        const res = await fetch(`http://127.0.0.1:${port}/api/events/stream`, {
          headers: {
            Cookie: `${SESSION_COOKIE_NAME}=${token}`,
          },
          signal: controller.signal,
        });

        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/event-stream");
        expect(subscribe).toHaveBeenCalledWith(
          [98765],
          expect.any(Function),
        );

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let accumulated = "";
        while (!accumulated.includes("pr_opened")) {
          const chunk = await reader.read();
          if (chunk.done) break;
          accumulated += decoder.decode(chunk.value, { stream: true });
        }
        controller.abort();

        expect(accumulated).toContain("event: connected");
        expect(accumulated).toContain("event: diagnosis.status");
        expect(accumulated).toContain('"stage":"pr_opened"');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwtSecret;
    }
  });
});

describe("Production Security Hardening (Helmet, CORS, Rate Limiting)", () => {
  it("sets Helmet security headers, strict credentialed CORS, and enforces rate limits", async () => {
    const { app } = createTestContext({
      frontendUrl: "https://ci-healer.vercel.app",
      rateLimitConfig: {
        authMax: 2,
        webhookMax: 2,
      },
    });

    const healthRes = await request(app)
      .get("/health")
      .set("Origin", "https://ci-healer.vercel.app");

    expect(healthRes.status).toBe(200);
    expect(healthRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(healthRes.headers["access-control-allow-origin"]).toBe(
      "https://ci-healer.vercel.app",
    );
    expect(healthRes.headers["access-control-allow-credentials"]).toBe("true");

    // Rate limit on /api/auth/*
    await request(app).post("/api/auth/logout");
    await request(app).post("/api/auth/logout");
    const authLimited = await request(app).post("/api/auth/logout");
    expect(authLimited.status).toBe(429);

    // Rate limit on /api/webhooks/github
    await request(app).post("/api/webhooks/github").send({});
    await request(app).post("/api/webhooks/github").send({});
    const webhookLimited = await request(app)
      .post("/api/webhooks/github")
      .send({});
    expect(webhookLimited.status).toBe(429);
  });
});

describe("GitHub Installation Auto-Sync", () => {
  it("filters user installations by GITHUB_APP_ID and fetches accessible repositories", async () => {
    const prevAppId = process.env.GITHUB_APP_ID;
    process.env.GITHUB_APP_ID = "6022092";
    const originalFetch = globalThis.fetch;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/user")) {
        return new Response(
          JSON.stringify({
            id: 777,
            login: "SiddhCodes",
            email: "siddh@example.com",
            avatar_url: "https://avatars.githubusercontent.com/u/777",
          }),
          { status: 200 },
        );
      }
      if (url.includes("/user/installations?")) {
        return new Response(
          JSON.stringify({
            installations: [
              {
                id: 55501,
                app_id: 6022092,
                account: { id: 777, login: "SiddhCodes", type: "User" },
                repository_selection: "selected",
              },
              {
                id: 99902,
                app_id: 1111111,
                account: { id: 888, login: "other-app", type: "User" },
                repository_selection: "all",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/user/installations/55501/repositories")) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            repositories: [
              { id: 1001, full_name: "SiddhCodes/ci-healer-test", private: false },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    globalThis.fetch = mockFetch as typeof fetch;

    try {
      const client = createGitHubOAuthClient();
      const result = await client.fetchUserAndInstallations("gho_token");
      expect(result.user.login).toBe("SiddhCodes");
      expect(result.installations).toHaveLength(1);
      expect(result.installations[0]?.id).toBe(55501);
      expect(result.installations[0]?.repositories).toEqual([
        { id: 1001, full_name: "SiddhCodes/ci-healer-test", private: false },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevAppId === undefined) delete process.env.GITHUB_APP_ID;
      else process.env.GITHUB_APP_ID = prevAppId;
    }
  });

  it("auto-syncs linked installations in GET /api/installations when DB has 0 linked installations", async () => {
    const prevJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;

    try {
      const listByInstallationIds = vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            installationId: 55501,
            accountLogin: "SiddhCodes",
            accountType: "User",
            ownerGithubId: "777",
            repositorySelection: "selected",
            repositories: [
              {
                id: 1001,
                fullName: "SiddhCodes/ci-healer-test",
                private: false,
              },
            ],
            suspendedAt: null,
            settings: {
              autoDraftPr: true,
              protectedPaths: [".env*", "pnpm-lock.yaml"],
              allowedCategories: [],
            },
          },
        ]);

      const syncUserInstallations = vi.fn().mockResolvedValue([55501]);

      const { app } = createTestContext({
        installationStore: {
          handleInstallationEvent: vi.fn(),
          handleInstallationReposEvent: vi.fn(),
          listByInstallationIds,
          updateSettings: vi.fn(),
        },
        authStore: {
          upsertUserAndLinkInstallations: vi.fn(),
          syncUserInstallations,
          getMe: vi.fn(),
          saveByokKey: vi.fn(),
          removeByokKey: vi.fn(),
        },
        githubOAuth: {
          exchangeCodeForToken: vi.fn(),
          fetchUserAndInstallations: vi.fn(),
          fetchInstallationsWithRepos: vi.fn(),
        },
      });

      const token = signAuthToken(
        {
          userId: "user-777",
          githubId: "777",
          username: "SiddhCodes",
          installationIds: [],
        },
        JWT_SECRET,
      );

      const res = await request(app)
        .get("/api/installations")
        .set("Cookie", `${SESSION_COOKIE_NAME}=${token}`);

      expect(res.status).toBe(200);
      expect(syncUserInstallations).toHaveBeenCalledWith(
        "user-777",
        expect.any(Function),
      );
      expect(res.body.installations).toHaveLength(1);
      expect(res.body.installations[0].repositories[0].fullName).toBe(
        "SiddhCodes/ci-healer-test",
      );
    } finally {
      if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwtSecret;
    }
  });

  it("caches resolved installationIds in Redis via createMongoJwtAuthResolver to avoid per-request DB lookups", async () => {
    const cacheMap = new Map<string, number[]>();
    const installationIdsCache: InstallationIdsCache = {
      get: vi.fn(async (githubId) => cacheMap.get(githubId) ?? null),
      set: vi.fn(async (githubId, ids) => {
        cacheMap.set(githubId, ids);
      }),
      invalidate: vi.fn(async (githubId) => {
        cacheMap.delete(githubId);
      }),
    };

    cacheMap.set("777", [55501]);
    const resolver = createMongoJwtAuthResolver({
      secret: JWT_SECRET,
      installationIdsCache,
    });
    const token = signAuthToken(
      { userId: "user-777", githubId: "777", username: "SiddhCodes" },
      JWT_SECRET,
    );

    const { app } = createTestContext({
      authResolver: resolver,
      runsStore: {
        listRuns: vi.fn().mockResolvedValue({
          runs: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
          stats: {
            totalRunsAnalyzed: 0,
            meanLatencyMs: 0,
            autoFixPrsOpened: 0,
            topFailureCategory: null,
            failureCategoryBreakdown: [],
          },
        }),
        getRunById: vi.fn(),
        getStats: vi.fn(),
      },
    });

    const res = await request(app)
      .get("/api/runs")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(installationIdsCache.get).toHaveBeenCalledWith("777");
  });

  it("paginates /user/installations and installation repositories across GitHub Link rel=next headers", async () => {
    const prevAppId = process.env.GITHUB_APP_ID;
    process.env.GITHUB_APP_ID = "6022092";
    const originalFetch = globalThis.fetch;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/user")) {
        return new Response(
          JSON.stringify({
            id: 777,
            login: "SiddhCodes",
            email: null,
            avatar_url: "https://avatars.githubusercontent.com/u/777",
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/installations?per_page=100") {
        return new Response(
          JSON.stringify({
            installations: [
              {
                id: 55501,
                app_id: 6022092,
                account: { id: 777, login: "SiddhCodes", type: "User" },
                repository_selection: "selected",
              },
            ],
          }),
          {
            status: 200,
            headers: {
              Link: '<https://api.github.com/user/installations?per_page=100&page=2>; rel="next"',
            },
          },
        );
      }
      if (url === "https://api.github.com/user/installations?per_page=100&page=2") {
        return new Response(
          JSON.stringify({
            installations: [
              {
                id: 55502,
                app_id: 6022092,
                account: { id: 888, login: "acme-org", type: "Organization" },
                repository_selection: "all",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/installations/55501/repositories?per_page=100") {
        return new Response(
          JSON.stringify({
            repositories: [{ id: 1, full_name: "SiddhCodes/repo-1", private: false }],
          }),
          {
            status: 200,
            headers: {
              Link: '<https://api.github.com/user/installations/55501/repositories?per_page=100&page=2>; rel="next"',
            },
          },
        );
      }
      if (url === "https://api.github.com/user/installations/55501/repositories?per_page=100&page=2") {
        return new Response(
          JSON.stringify({
            repositories: [{ id: 2, full_name: "SiddhCodes/repo-2", private: true }],
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/installations/55502/repositories?per_page=100") {
        return new Response(
          JSON.stringify({
            repositories: [{ id: 3, full_name: "acme-org/repo-3", private: true }],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    globalThis.fetch = mockFetch as typeof fetch;

    try {
      const client = createGitHubOAuthClient();
      const result = await client.fetchUserAndInstallations("gho_token");
      expect(result.installations).toHaveLength(2);
      expect(result.installations[0]?.repositories).toEqual([
        { id: 1, full_name: "SiddhCodes/repo-1", private: false },
        { id: 2, full_name: "SiddhCodes/repo-2", private: true },
      ]);
      expect(result.installations[1]?.repositories).toEqual([
        { id: 3, full_name: "acme-org/repo-3", private: true },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevAppId === undefined) delete process.env.GITHUB_APP_ID;
      else process.env.GITHUB_APP_ID = prevAppId;
    }
  });
});
