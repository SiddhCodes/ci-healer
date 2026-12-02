import type { Octokit } from "@octokit/rest";
import AdmZip from "adm-zip";
import { describe, expect, it, vi } from "vitest";
import {
  createCachedInstallationOctokit,
  fetchCommitAndPrContext,
  fetchFailedJobLogs,
  normalizePrivateKey,
} from "./client.js";

describe("github client", () => {
  it("normalizes escaped newlines in GitHub private key", () => {
    const normalized = normalizePrivateKey(
      "-----BEGIN RSA PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END RSA PRIVATE KEY-----",
    );

    expect(normalized).toBe(
      "-----BEGIN RSA PRIVATE KEY-----\nLINE1\nLINE2\n-----END RSA PRIVATE KEY-----",
    );
  });

  it("fetches failed job logs and extracts failed step names (including zipped logs)", async () => {
    const zip = new AdmZip();
    zip.addFile("job.txt", Buffer.from("Error: zipped failure log", "utf8"));
    const zipBuffer = zip.toBuffer();

    const listJobsMock = vi.fn().mockResolvedValue({
      data: {
        jobs: [
          {
            id: 1,
            name: "lint",
            conclusion: "success",
            steps: [{ name: "Run eslint", conclusion: "success" }],
          },
          {
            id: 2,
            name: "unit-tests",
            conclusion: "failure",
            steps: [
              { name: "Checkout", conclusion: "success" },
              { name: "Run vitest", conclusion: "failure" },
            ],
          },
        ],
      },
    });

    const downloadLogsMock = vi.fn().mockResolvedValue({
      data: zipBuffer,
    });

    const mockOctokit = {
      actions: {
        listJobsForWorkflowRun: listJobsMock,
        downloadJobLogsForWorkflowRun: downloadLogsMock,
      },
    } as unknown as Octokit;

    const logs = await fetchFailedJobLogs(mockOctokit, "acme", "ci-healer", 999);

    expect(downloadLogsMock).toHaveBeenCalledTimes(1);
    expect(downloadLogsMock).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      job_id: 2,
    });
    expect(logs).toEqual([
      {
        jobId: 2,
        jobName: "unit-tests",
        failedSteps: ["Run vitest"],
        rawLog: "Error: zipped failure log",
      },
    ]);
  });

  it("fetches commit diff and PR changed files when prNumber is present", async () => {
    const getCommitMock = vi.fn().mockResolvedValue({
      data: {
        sha: "abc123",
        commit: { message: "fix: break things" },
        files: [
          {
            filename: "src/index.ts",
            status: "modified",
            additions: 2,
            deletions: 1,
            changes: 3,
            patch: "@@ -1,1 +1,2 @@",
          },
        ],
      },
    });

    const listFilesMock = vi.fn().mockResolvedValue({
      data: [
        {
          filename: "src/index.ts",
          status: "modified",
          additions: 2,
          deletions: 1,
          changes: 3,
          patch: "@@ -1,1 +1,2 @@",
        },
      ],
    });

    const mockOctokit = {
      repos: { getCommit: getCommitMock },
      pulls: { listFiles: listFilesMock },
    } as unknown as Octokit;

    const withPr = await fetchCommitAndPrContext(
      mockOctokit,
      "acme",
      "ci-healer",
      "abc123",
      17,
    );

    expect(withPr.commitMessage).toBe("fix: break things");
    expect(withPr.commitFiles).toHaveLength(1);
    expect(withPr.prFiles).toHaveLength(1);
    expect(listFilesMock).toHaveBeenCalledTimes(1);

    listFilesMock.mockClear();
    const withoutPr = await fetchCommitAndPrContext(
      mockOctokit,
      "acme",
      "ci-healer",
      "abc123",
      null,
    );

    expect(withoutPr.prFiles).toEqual([]);
    expect(listFilesMock).not.toHaveBeenCalled();
  });

  it("uses cached installation token from Redis without performing JWT exchange", async () => {
    const cacheGet = vi.fn().mockResolvedValue("ghs_cached_token_123");
    const cacheSet = vi.fn();

    const octokit = await createCachedInstallationOctokit(
      98765,
      { get: cacheGet, set: cacheSet },
      { appId: "123", privateKey: "unused-when-cached" },
    );

    expect(cacheGet).toHaveBeenCalledWith("gh:inst_token:98765");
    expect(cacheSet).not.toHaveBeenCalled();
    expect(octokit).toBeDefined();
  });
});
