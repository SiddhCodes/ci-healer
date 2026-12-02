import { configureStore } from "@reduxjs/toolkit";
import { baseApi } from "./baseApi";
import "./authApi";
import "./installationsApi";
import "./runsApi";
import "./settingsApi";
import { telemetrySlice } from "./telemetrySlice";

export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
    telemetry: telemetrySlice.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(baseApi.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
