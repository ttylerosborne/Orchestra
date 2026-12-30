// Asks Orchestra whether it is well, and exits with 1 if it isn't or doesn't answer. Run by .github/workflows/health.yml.
// Usage: node scripts/check-health.mjs https://your-app.vercel.app
const TRIES = 3;
const PAUSE_MS = Number(process.env.HEALTH_PAUSE_MS ?? 20_000);

const site = process.argv[2];
if (!site) {
  console.error("No address to check. Set the website in the repository's About box on GitHub.");
  process.exit(1);
}
const url = new URL("/api/health", site);

for (let attempt = 1; ; attempt++) {
  let problem;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: "application/json" } });
    const body = await res.text();
    // A sign-in page or a "not found" page can answer too, so only a real answer from the health check counts.
    const health = JSON.parse(body);
    if (res.ok && health.ok === true && health.checks?.database === "ok") {
      console.log("Orchestra is well:", JSON.stringify(health.checks));
      break;
    }
    problem = `answered ${res.status}: ${JSON.stringify(health.checks ?? health).slice(0, 300)}`;
  } catch (e) {
    problem = e instanceof SyntaxError ? "did not answer with a health report" : `did not answer (${e.cause?.code ?? e.name})`;
  }
  console.error(`Try ${attempt} of ${TRIES}: Orchestra ${problem}`);
  if (attempt === TRIES) {
    console.error("See Status in Orchestra's Settings. If the database is down, check whether Supabase has paused the project.");
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
}
