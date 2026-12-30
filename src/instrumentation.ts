import { waitUntil } from "@vercel/functions";
import type { Instrumentation } from "next";

/** Next.js calls this for errors nothing else caught: in a page, a server action or a route. withAgent logs its own. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const logged = import("./lib/log-web-error").then(({ logWebError }) => logWebError(error, request, context));
  // Next.js doesn't wait for this hook when a page fails, and Vercel may stop the server once the page is sent.
  // Next's own after() can't be used here, because the hook runs outside the request. Off Vercel this does nothing.
  waitUntil(logged);
  await logged;
};
