import type {
  InstallationDto,
  InstallationSettingsUpdate,
} from "@ci-healer/shared";
import { baseApi } from "./baseApi";

export const settingsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    updateInstallationSettings: builder.mutation<
      { installation: InstallationDto },
      { installationId: number; settings: InstallationSettingsUpdate }
    >({
      query: ({ installationId, settings }) => ({
        url: `/api/installations/${installationId}/settings`,
        method: "PATCH",
        body: settings,
      }),
      invalidatesTags: ["Installations"],
    }),
  }),
});

export const { useUpdateInstallationSettingsMutation } = settingsApi;
