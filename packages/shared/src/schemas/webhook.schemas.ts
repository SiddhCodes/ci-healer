import { z } from "zod";

export const WebhookPullRequestRefSchema = z
  .object({
    id: z.number().int().optional(),
    number: z.number().int().positive(),
    url: z.string().optional(),
  })
  .passthrough();

export const WebhookWorkflowRunSchema = z
  .object({
    action: z.string(),
    workflow_run: z
      .object({
        id: z.number().int().positive(),
        name: z.string().nullable().default("CI"),
        run_attempt: z.number().int().positive().default(1),
        head_sha: z.string().min(1),
        head_branch: z.string().nullable().default(""),
        status: z.string(),
        conclusion: z.string().nullable(),
        html_url: z.string().url(),
        pull_requests: z.array(WebhookPullRequestRefSchema).default([]),
      })
      .passthrough(),
    repository: z
      .object({
        id: z.number().int().positive(),
        name: z.string().min(1),
        full_name: z.string().min(1),
        owner: z
          .object({
            login: z.string().min(1),
          })
          .passthrough(),
      })
      .passthrough(),
    installation: z
      .object({
        id: z.number().int().positive(),
      })
      .passthrough()
      .optional(),
    sender: z
      .object({
        login: z.string().optional(),
        type: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type WebhookWorkflowRun = z.infer<typeof WebhookWorkflowRunSchema>;

export const WebhookInstallationRepoSchema = z
  .object({
    id: z.number().int().positive(),
    full_name: z.string().min(1),
    private: z.boolean().default(false),
  })
  .passthrough();

export const WebhookInstallationSchema = z
  .object({
    action: z.string(),
    installation: z
      .object({
        id: z.number().int().positive(),
        account: z
          .object({
            id: z.number().int().positive().optional(),
            login: z.string().min(1),
            type: z.enum(["User", "Organization"]).default("Organization"),
          })
          .passthrough(),
        repository_selection: z.enum(["all", "selected"]).default("selected"),
      })
      .passthrough(),
    repositories: z.array(WebhookInstallationRepoSchema).optional(),
  })
  .passthrough();

export type WebhookInstallation = z.infer<typeof WebhookInstallationSchema>;

export const WebhookInstallationReposSchema = z
  .object({
    action: z.enum(["added", "removed"]),
    installation: z
      .object({
        id: z.number().int().positive(),
        repository_selection: z.enum(["all", "selected"]).optional(),
      })
      .passthrough(),
    repositories_added: z.array(WebhookInstallationRepoSchema).default([]),
    repositories_removed: z.array(WebhookInstallationRepoSchema).default([]),
  })
  .passthrough();

export type WebhookInstallationRepos = z.infer<
  typeof WebhookInstallationReposSchema
>;
