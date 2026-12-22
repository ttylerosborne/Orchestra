import { json, withAgent } from "@/lib/api";
import { openApiDocument } from "@/lib/openapi";

export const GET = withAgent(async () => json(openApiDocument()));
