import type { AuthMeResponseDto } from "@ci-healer/shared";
import { baseApi } from "./baseApi";

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getMe: builder.query<AuthMeResponseDto, void>({
      query: () => "/api/auth/me",
      providesTags: ["User", "Installations"],
    }),

    getQuota: builder.query<
      {
        used: number;
        limit: number | null;
        plan: "free" | "byok";
        hasCustomKey: boolean;
        quotaResetAt: string;
      },
      void
    >({
      query: () => "/api/auth/me",
      transformResponse: (response: AuthMeResponseDto) => ({
        used: response.user.monthlyHealsUsed,
        limit: response.user.monthlyQuotaLimit,
        plan: response.user.plan,
        hasCustomKey: response.user.hasCustomKey,
        quotaResetAt: response.user.quotaResetAt,
      }),
      providesTags: ["User"],
    }),

    logout: builder.mutation<{ ok: boolean }, void>({
      query: () => ({
        url: "/api/auth/logout",
        method: "POST",
      }),
      invalidatesTags: ["User", "Installations", "Runs"],
    }),

    saveByokKey: builder.mutation<
      { hasCustomKey: true; plan: "byok" },
      { apiKey: string }
    >({
      query: (body) => ({
        url: "/api/auth/byok",
        method: "PUT",
        body,
      }),
      invalidatesTags: ["User"],
    }),

    removeByokKey: builder.mutation<
      { hasCustomKey: false; plan: "free" },
      void
    >({
      query: () => ({
        url: "/api/auth/byok",
        method: "DELETE",
      }),
      invalidatesTags: ["User"],
    }),
  }),
});

export const {
  useGetMeQuery,
  useGetQuotaQuery,
  useLogoutMutation,
  useSaveByokKeyMutation,
  useRemoveByokKeyMutation,
} = authApi;
