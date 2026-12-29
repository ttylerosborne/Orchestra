import { json } from "@/lib/api";
import { publicHealth, type Health } from "@/lib/health";
import { getHealth } from "@/lib/repo";

export const dynamic = "force-dynamic";

const WAIT_MS = 10_000;

/** Calls that arrive together share one look, so many of them can't use up the database's connections. */
let looking: Promise<Health> | null = null;
const look = () => (looking ??= getHealth().finally(() => (looking = null)));

/**
 * For the scheduled check in .github/workflows/health.yml, which has no key. So it only says which part is
 * unwell, with no numbers. The numbers are on GET /api/v1/health and in Settings.
 * Asking the database is also what keeps the free Supabase project from being paused.
 */
export async function GET() {
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the database took too long to answer")), WAIT_MS);
  });
  const health = await Promise.race([look(), tooLong])
    .catch((e) => {
      console.error("health check", e);
      return null;
    })
    .finally(() => clearTimeout(timer));
  const answer = publicHealth(health);
  return json(answer, answer.ok ? 200 : 503);
}
