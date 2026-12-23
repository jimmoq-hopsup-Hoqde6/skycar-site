import "server-only";
import { createEstimateProvider, estimateHandlers } from "@/server/quoting/estimate-http";

// The AI quoting service is configured by environment, never in code. See docs/contracts/ai-quoting-service.md.
export const requestEstimate = createEstimateProvider({
  serviceUrl: process.env.QUOTING_SERVICE_URL || undefined,
  serviceKey: process.env.QUOTING_SERVICE_KEY || undefined,
  environment: process.env.SKYCAR_ENV ?? "demo",
});
export const estimateApi = estimateHandlers({ requestEstimate });
