import type { Instrumentation } from "next";

/** Next.js calls this for errors nothing else caught: in a page, a server action or a route. withAgent logs its own. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const { logWebError } = await import("./lib/log-web-error");
  await logWebError(error, request, context);
};
