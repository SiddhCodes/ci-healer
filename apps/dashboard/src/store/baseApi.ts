import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";

export const API_BASE_URL =
  import.meta.env.VITE_API_URL ?? "http://localhost:3000";

export const GITHUB_APP_SLUG =
  import.meta.env.VITE_GITHUB_APP_SLUG ?? "ci-healer";

export const GITHUB_REPO_URL =
  import.meta.env.VITE_GITHUB_REPO_URL ??
  `https://github.com/apps/${GITHUB_APP_SLUG}`;

export const baseApi = createApi({
  reducerPath: "api",
  baseQuery: fetchBaseQuery({
    baseUrl: API_BASE_URL,
    credentials: "include",
  }),
  tagTypes: ["Runs", "Installations", "User"],
  endpoints: () => ({}),
});
