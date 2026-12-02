import type { InstallationDto } from "@ci-healer/shared";
import { baseApi } from "./baseApi";

export const installationsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getInstallations: builder.query<{ installations: InstallationDto[] }, void>({
      query: () => "/api/installations",
      providesTags: ["Installations"],
    }),
  }),
});

export const { useGetInstallationsQuery } = installationsApi;
