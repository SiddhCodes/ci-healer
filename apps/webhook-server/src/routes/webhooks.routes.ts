import {
  CI_DIAGNOSIS_QUEUE_NAME,
  CiDiagnosisJobSchema,
  WebhookInstallationReposSchema,
  WebhookInstallationSchema,
  WebhookWorkflowRunSchema,
} from "@ci-healer/shared";
import { verify } from "@octokit/webhooks-methods";
import express, { type Request, type RequestHandler, type Response, Router } from "express";
import { getSingleHeader, parseWithSchema } from "../middleware/validateRequest.js";
import type { WebhookAppDependencies } from "../types.js";

const BOT_BRANCH_PREFIX = "ci-healer/fix-";
const BOT_SENDER_LOGIN_MARKER = "ci-healer";
const QUEUE_JOB_ATTEMPTS = 3;
const QUEUE_BACKOFF_DELAY_MS = 2000;
const QUEUE_REMOVE_ON_COMPLETE = { count: 200, age: 24 * 3600 };
const QUEUE_REMOVE_ON_FAIL = { count: 500, age: 7 * 24 * 3600 };

type WebhookDeps = Pick<
  WebhookAppDependencies,
  | "webhookSecret"
  | "queue"
  | "acquireShaDedup"
  | "installationStore"
  | "onInstallationUpdated"
>;

/** Verifies GitHub's HMAC-SHA256 webhook signature against the raw JSON buffer. */
async function verifyAndParseWebhook(
  req: Request,
  res: Response,
  webhookSecret: string,
): Promise<{ eventName: string | undefined; payload: unknown } | null> {
  const signature = getSingleHeader(req, "x-hub-signature-256");
  if (!signature) {
    res.status(401).json({ error: "Missing X-Hub-Signature-256 header" });
    return null;
  }

  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ error: "Expected raw JSON request body" });
    return null;
  }

  const rawBody = req.body.toString("utf8");
  const isValid = await verify(webhookSecret, rawBody, signature);
  if (!isValid) {
    res.status(401).json({ error: "Invalid webhook signature" });
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    res.status(400).json({ error: "Invalid JSON payload" });
    return null;
  }

  return {
    eventName: getSingleHeader(req, "x-github-event"),
    payload: parsedJson,
  };
}

/** Filters bot self-loops, deduplicates parallel matrix runs by SHA, and enqueues BullMQ job. */
async function handleWorkflowRunWebhook(
  parsedJson: unknown,
  deps: WebhookDeps,
  res: Response,
): Promise<void> {
  const payload = parseWithSchema(
    WebhookWorkflowRunSchema,
    parsedJson,
    res,
    "Invalid workflow_run payload",
  );
  if (!payload) return;

  // O(1) bot-branch self-loop guard: never re-diagnose our own Draft Fix PR runs.
  const isBotBranch =
    payload.workflow_run.head_branch?.startsWith(BOT_BRANCH_PREFIX) ?? false;
  if (isBotBranch) {
    res.status(200).json({ ignored: "bot_branch_verification" });
    return;
  }

  const isBotSender =
    payload.sender?.type === "Bot" &&
    (payload.sender.login?.includes(BOT_SENDER_LOGIN_MARKER) ?? false);
  if (isBotSender) {
    res.status(200).json({ ignored: "bot_branch" });
    return;
  }

  if (
    payload.action !== "completed" ||
    payload.workflow_run.conclusion !== "failure"
  ) {
    res.status(200).json({
      status: "ignored",
      reason: `Ignored action=${payload.action} conclusion=${payload.workflow_run.conclusion ?? "null"}`,
    });
    return;
  }

  if (!payload.installation?.id) {
    res.status(400).json({ error: "Missing installation ID in payload" });
    return;
  }

  const jobData = parseWithSchema(
    CiDiagnosisJobSchema,
    {
      installationId: payload.installation.id,
      repoOwner: payload.repository.owner.login,
      repoName: payload.repository.name,
      repoFullName: payload.repository.full_name,
      workflowRunId: payload.workflow_run.id,
      workflowName: payload.workflow_run.name ?? "CI",
      runAttempt: payload.workflow_run.run_attempt,
      headSha: payload.workflow_run.head_sha,
      headBranch: payload.workflow_run.head_branch ?? "",
      prNumber: payload.workflow_run.pull_requests[0]?.number ?? null,
      htmlUrl: payload.workflow_run.html_url,
    },
    res,
    "Invalid workflow_run job payload",
  );
  if (!jobData) return;

  // Redis SHA deduplication (10-minute TTL) to collapse parallel matrix failures.
  if (deps.acquireShaDedup) {
    const acquired = await deps.acquireShaDedup(
      jobData.repoFullName,
      jobData.headSha,
    );
    if (!acquired) {
      res.status(200).json({
        status: "ignored",
        ignored: "duplicate_sha",
      });
      return;
    }
  }

  const jobId = `${payload.repository.id}-${jobData.workflowRunId}-${jobData.runAttempt}`;

  await deps.queue.add(CI_DIAGNOSIS_QUEUE_NAME, jobData, {
    jobId,
    attempts: QUEUE_JOB_ATTEMPTS,
    backoff: {
      type: "exponential",
      delay: QUEUE_BACKOFF_DELAY_MS,
    },
    removeOnComplete: QUEUE_REMOVE_ON_COMPLETE,
    removeOnFail: QUEUE_REMOVE_ON_FAIL,
  });

  res.status(202).json({
    status: "queued",
    jobId,
  });
}

/** Handles GitHub App webhook ingestion: HMAC verification, installation sync, and job queuing. */
export function createWebhooksRouter(
  deps: WebhookDeps,
  webhookRateLimiter: RequestHandler,
): Router {
  const router = Router();

  router.post(
    "/github",
    webhookRateLimiter,
    express.raw({ type: "application/json" }),
    async (req: Request, res: Response) => {
      const verified = await verifyAndParseWebhook(req, res, deps.webhookSecret);
      if (!verified) return;

      const { eventName, payload } = verified;

      if (eventName === "installation") {
        const parsedInstallation = parseWithSchema(
          WebhookInstallationSchema,
          payload,
          res,
          "Invalid installation payload",
        );
        if (!parsedInstallation) return;

        await deps.installationStore?.handleInstallationEvent(parsedInstallation);
        await deps.onInstallationUpdated?.(
          parsedInstallation.installation.id,
          parsedInstallation.installation.account.id !== undefined
            ? String(parsedInstallation.installation.account.id)
            : undefined,
        );

        res.status(200).json({
          status: "synced",
          event: "installation",
          action: parsedInstallation.action,
          installationId: parsedInstallation.installation.id,
        });
        return;
      }

      if (eventName === "installation_repositories") {
        const parsedRepos = parseWithSchema(
          WebhookInstallationReposSchema,
          payload,
          res,
          "Invalid installation_repositories payload",
        );
        if (!parsedRepos) return;

        await deps.installationStore?.handleInstallationReposEvent(parsedRepos);
        await deps.onInstallationUpdated?.(parsedRepos.installation.id);

        res.status(200).json({
          status: "synced",
          event: "installation_repositories",
          action: parsedRepos.action,
          installationId: parsedRepos.installation.id,
        });
        return;
      }

      if (eventName !== "workflow_run") {
        res.status(200).json({
          status: "ignored",
          reason: `Unsupported event: ${eventName ?? "unknown"}`,
        });
        return;
      }

      await handleWorkflowRunWebhook(payload, deps, res);
    },
  );

  return router;
}
