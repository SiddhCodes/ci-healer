import {
  DiagnosisReport,
  WorkflowRunRecord,
} from "@ci-healer/db";
import type {
  DashboardStatsDto,
  FailureCategory,
  PaginatedRunsResponseDto,
  RunDetailDto,
  RunListItemDto,
} from "@ci-healer/shared";
import mongoose from "mongoose";

export interface ListRunsFilter {
  installationIds?: number[];
  repoFullName?: string;
  failureCategory?: FailureCategory;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface RunsStore {
  listRuns(filter: ListRunsFilter): Promise<PaginatedRunsResponseDto>;
  getRunById(
    id: string,
    installationIds?: number[],
  ): Promise<
    | { kind: "ok"; data: RunDetailDto }
    | { kind: "invalid_id" }
    | { kind: "not_found" }
    | { kind: "forbidden" }
  >;
  getStats(installationIds?: number[]): Promise<DashboardStatsDto>;
}

const NON_BOT_BRANCH_FILTER = { $not: /^ci-healer\/fix-/ };
const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;
const TERMINAL_RUN_STATUSES = ["completed", "pr_opened", "failed"] as const;

async function computeAggregatedStats(
  installationIds?: number[],
): Promise<DashboardStatsDto> {
  if (installationIds && installationIds.length === 0) {
    return {
      totalRunsAnalyzed: 0,
      meanLatencyMs: 0,
      autoFixPrsOpened: 0,
      topFailureCategory: null,
      failureCategoryBreakdown: [],
    };
  }

  const tenantRunFilter: Record<string, unknown> = {
    headBranch: NON_BOT_BRANCH_FILTER,
    ...(installationIds ? { installationId: { $in: installationIds } } : {}),
  };

  let reportMatchFilter: Record<string, unknown> = {};
  {
    const tenantRunIds = await WorkflowRunRecord.find(tenantRunFilter)
      .select("_id")
      .lean();
    const ids = tenantRunIds.map((r) => r._id);
    if (ids.length === 0) {
      return {
        totalRunsAnalyzed: 0,
        meanLatencyMs: 0,
        autoFixPrsOpened: 0,
        topFailureCategory: null,
        failureCategoryBreakdown: [],
      };
    }
    reportMatchFilter = { workflowRunRecordId: { $in: ids } };
  }

  const [totalRunsAnalyzed, autoFixPrsOpened, latencyAgg, categoryAgg] =
    await Promise.all([
      WorkflowRunRecord.countDocuments({
        ...tenantRunFilter,
        status: { $in: [...TERMINAL_RUN_STATUSES] },
      }),
      WorkflowRunRecord.countDocuments({
        ...tenantRunFilter,
        status: "pr_opened",
      }),
      DiagnosisReport.aggregate<{ avgLatency: number }>([
        {
          $match: {
            ...reportMatchFilter,
            latencyMs: { $type: "number" },
          },
        },
        { $group: { _id: null, avgLatency: { $avg: "$latencyMs" } } },
      ]),
      DiagnosisReport.aggregate<{ _id: FailureCategory; count: number }>([
        ...(Object.keys(reportMatchFilter).length > 0
          ? [{ $match: reportMatchFilter }]
          : []),
        { $group: { _id: "$failureCategory", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

  const failureCategoryBreakdown = categoryAgg.map((entry) => ({
    category: entry._id,
    count: entry.count,
  }));

  return {
    totalRunsAnalyzed,
    meanLatencyMs: Math.round(latencyAgg[0]?.avgLatency ?? 0),
    autoFixPrsOpened,
    topFailureCategory: failureCategoryBreakdown[0] ?? null,
    failureCategoryBreakdown,
  };
}

export function createMongoRunsStore(): RunsStore {
  return {
    async listRuns(filter: ListRunsFilter): Promise<PaginatedRunsResponseDto> {
      const limit = Math.min(
        Math.max(1, filter.limit ?? DEFAULT_PAGE_LIMIT),
        MAX_PAGE_LIMIT,
      );
      const page = Math.max(1, filter.page ?? 1);
      const skip = (page - 1) * limit;

      if (filter.installationIds && filter.installationIds.length === 0) {
        return {
          runs: [],
          pagination: { page, limit, total: 0, totalPages: 0 },
          stats: {
            totalRunsAnalyzed: 0,
            meanLatencyMs: 0,
            autoFixPrsOpened: 0,
            topFailureCategory: null,
            failureCategoryBreakdown: [],
          },
        };
      }

      const stats = await computeAggregatedStats(filter.installationIds);

      let matchingRecordIds: mongoose.Types.ObjectId[] | undefined;
      if (filter.failureCategory) {
        const reportFilter: Record<string, unknown> = {};
        if (filter.installationIds) {
          reportFilter.installationId = { $in: filter.installationIds };
        }
        reportFilter.failureCategory = filter.failureCategory;

        const reports = await DiagnosisReport.find(reportFilter)
          .select("workflowRunRecordId")
          .lean();
        matchingRecordIds = reports.map((r) => r.workflowRunRecordId);
        if (matchingRecordIds.length === 0) {
          return {
            runs: [],
            pagination: { page, limit, total: 0, totalPages: 0 },
            stats,
          };
        }
      }

      const query: Record<string, unknown> = {
        headBranch: NON_BOT_BRANCH_FILTER,
      };
      if (filter.installationIds) {
        query.installationId = { $in: filter.installationIds };
      }
      if (filter.repoFullName) {
        query.repoFullName = filter.repoFullName;
      }
      if (filter.status) {
        query.status =
          filter.status === "running"
            ? { $in: ["queued", "processing"] }
            : filter.status;
      }
      if (matchingRecordIds) {
        query._id = { $in: matchingRecordIds };
      }

      if (filter.search) {
        const escaped = filter.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const searchRegex = new RegExp(escaped, "i");
        const reportSearchFilter: Record<string, unknown> = {};
        if (filter.installationIds) {
          reportSearchFilter.installationId = { $in: filter.installationIds };
        }
        reportSearchFilter.rootCauseTitle = searchRegex;

        const matchingTitleReports = await DiagnosisReport.find(reportSearchFilter)
          .select("workflowRunRecordId")
          .lean();
        const titleMatchedIds = matchingTitleReports.map(
          (r) => r.workflowRunRecordId,
        );

        query.$or = [
          { repoFullName: searchRegex },
          { workflowName: searchRegex },
          { headBranch: searchRegex },
          ...(titleMatchedIds.length > 0
            ? [{ _id: { $in: titleMatchedIds } }]
            : []),
        ];
      }

      const [total, records] = await Promise.all([
        WorkflowRunRecord.countDocuments(query),
        WorkflowRunRecord.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ]);

      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

      if (records.length === 0) {
        return {
          runs: [],
          pagination: { page, limit, total, totalPages },
          stats,
        };
      }

      const recordIds = records.map((r) => r._id);
      const reports = await DiagnosisReport.find({
        workflowRunRecordId: { $in: recordIds },
      }).lean();

      const reportByRecordId = new Map(
        reports.map((report) => [report.workflowRunRecordId.toString(), report]),
      );

      const runs: RunListItemDto[] = records.map((record) => {
        const report = reportByRecordId.get(record._id.toString());
        return {
          id: record._id.toString(),
          repoFullName: record.repoFullName,
          workflowRunId: record.workflowRunId,
          workflowName: record.workflowName,
          runAttempt: record.runAttempt,
          headSha: record.headSha,
          headBranch: record.headBranch,
          prNumber: record.prNumber,
          htmlUrl: record.htmlUrl,
          status: record.status,
          failureCategory: report?.failureCategory ?? null,
          rootCauseTitle: report?.rootCauseTitle ?? null,
          confidenceScore: report?.confidenceScore ?? null,
          isAutoFixable: report?.isAutoFixable ?? null,
          latencyMs: report?.latencyMs ?? null,
          draftPrNumber: report?.draftPrNumber ?? null,
          draftPrUrl: report?.draftPrUrl ?? null,
          createdAt: record.createdAt.toISOString(),
          completedAt: record.completedAt
            ? record.completedAt.toISOString()
            : null,
        };
      });

      return {
        runs,
        pagination: { page, limit, total, totalPages },
        stats,
      };
    },

    async getRunById(id: string, installationIds?: number[]) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return { kind: "invalid_id" };
      }

      const record = await WorkflowRunRecord.findById(id).lean();
      if (!record) {
        return { kind: "not_found" };
      }

      if (
        installationIds &&
        !installationIds.includes(record.installationId)
      ) {
        return { kind: "forbidden" };
      }

      const report = await DiagnosisReport.findOne({
        workflowRunRecordId: record._id,
      }).lean();

      const data: RunDetailDto = {
        id: record._id.toString(),
        repoFullName: record.repoFullName,
        workflowRunId: record.workflowRunId,
        workflowName: record.workflowName,
        runAttempt: record.runAttempt,
        headSha: record.headSha,
        headBranch: record.headBranch,
        prNumber: record.prNumber,
        htmlUrl: record.htmlUrl,
        status: record.status,
        failureCategory: report?.failureCategory ?? null,
        rootCauseTitle: report?.rootCauseTitle ?? null,
        confidenceScore: report?.confidenceScore ?? null,
        isAutoFixable: report?.isAutoFixable ?? null,
        latencyMs: report?.latencyMs ?? null,
        draftPrNumber: report?.draftPrNumber ?? null,
        draftPrUrl: report?.draftPrUrl ?? null,
        createdAt: record.createdAt.toISOString(),
        completedAt: record.completedAt
          ? record.completedAt.toISOString()
          : null,
        errorMessage: record.errorMessage,
        diagnosis: report
          ? {
              failureCategory: report.failureCategory,
              rootCauseTitle: report.rootCauseTitle,
              rootCauseExplanation: report.rootCauseExplanation,
              confidenceScore: report.confidenceScore,
              isAutoFixable: report.isAutoFixable,
              patches: report.patches,
              promptTokens: report.promptTokens ?? null,
              candidatesTokens: report.candidatesTokens ?? null,
              latencyMs: report.latencyMs ?? null,
              commentId: report.commentId ?? null,
              commentUrl: report.commentUrl ?? null,
              draftPrNumber: report.draftPrNumber ?? null,
              draftPrUrl: report.draftPrUrl ?? null,
              draftPrBranch: report.draftPrBranch ?? null,
            }
          : null,
        contextSummary: record.contextSummary
          ? {
              failedJobCount: record.contextSummary.failedJobCount,
              failedJobs: record.contextSummary.failedJobs,
              referencedFiles: record.contextSummary.referencedFiles,
              commitSha: record.contextSummary.commitSha,
              commitMessage: record.contextSummary.commitMessage,
              changedFiles: record.contextSummary.changedFiles,
            }
          : null,
      };

      return { kind: "ok", data };
    },

    async getStats(installationIds?: number[]): Promise<DashboardStatsDto> {
      return computeAggregatedStats(installationIds);
    },
  };
}
