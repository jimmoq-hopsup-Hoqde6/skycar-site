import type { Instrumentation } from "next";

// One searchable log line for every unhandled server error. The route template and digest only:
// never the address, headers or message, which can hold customer details.
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest).slice(0, 64) : null;
  console.error(JSON.stringify({ event: "unhandled_server_error", route: context.routePath, type: context.routeType, method: request.method, digest }));
};
