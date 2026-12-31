// A performance budget for the three screens Tyler opens most, on a slow phone connection and a slow phone.
// The data is the demo data with 100 times the history, so a screen that sends all of it along shows up here.
// Sizes are the same on every run, so their budgets are tight, about a sixth above what the screens need today.
// Times depend on the machine, so theirs only catch a screen that has become a lot slower.
// Chromium only, because Safari can't be slowed down from a test.
import { expect, test, type Browser } from "@playwright/test";
import postgres from "postgres";
import { startDemo, type Demo } from "./support/demo";

const SCRIPT_KB = { today: 175, list: 195, task: 250 };
const PAGE_KB = 30; // the HTML, compressed
const FONT_KB = 90;
const LARGEST_PAINT_MS = 2500; // what Google calls good
const BLOCKED_MS = 600; // how long taps wait while scripts run, in all

const SLOW_4G = { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 };
const SLOWER_CPU = 4;

let demo: Demo;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  demo = await startDemo("speed", Number(process.env.E2E_PORT || 3100) + 2, { times: 100 });
});
test.afterAll(() => demo?.stop());

type Marks = { paint: number; blocked: number };

/** Opens a page the way a phone does the first time, with nothing in its cache. */
async function coldLoad(browser: Browser, path: string) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, storageState: "tests/e2e/.auth/owner.json" });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOWER_CPU });
    const types = new Map<string, string>();
    const bytes: Record<string, number> = {};
    cdp.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
    cdp.on("Network.loadingFinished", (e) => {
      const type = types.get(e.requestId) ?? "Other";
      bytes[type] = (bytes[type] ?? 0) + e.encodedDataLength;
    });
    await page.addInitScript(() => {
      const marks = { paint: 0, blocked: 0 };
      Object.assign(window, { marks });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (marks.paint = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (marks.blocked += Math.max(0, e.duration - 50)))).observe({ type: "longtask", buffered: true });
    });
    await page.goto(demo.baseURL + path, { waitUntil: "load" });
    await expect.poll(() => page.evaluate(() => (window as unknown as { marks: Marks }).marks.paint)).toBeGreaterThan(0);
    const marks = await page.evaluate(() => (window as unknown as { marks: Marks }).marks);
    const kb = (type: string) => Math.round((bytes[type] ?? 0) / 1024);
    return { script: kb("Script"), html: kb("Document"), font: kb("Font"), ...marks };
  } finally {
    await context.close();
  }
}

for (const screen of ["today", "list", "task"] as const) {
  test(`${screen} stays within its budget on a slow phone`, async ({ browser }) => {
    test.setTimeout(60_000);
    const path = screen === "today" ? "/" : demo.paths[screen];
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await coldLoad(browser, path));
    console.log(`${screen}: ${runs.map((r) => JSON.stringify(r, (_, v) => (typeof v === "number" ? Math.round(v) : v))).join(" ")}`);
    const { script, html, font } = runs[0];
    // Zero would mean that nothing was measured.
    for (const size of [script, html, font]) expect(size).toBeGreaterThan(0);
    expect(script, "KB of scripts").toBeLessThanOrEqual(SCRIPT_KB[screen]);
    expect(html, "KB of HTML").toBeLessThanOrEqual(PAGE_KB);
    expect(font, "KB of fonts").toBeLessThanOrEqual(FONT_KB);
    // The best of three: a busy machine makes a run slower, never faster.
    expect(Math.min(...runs.map((r) => r.paint)), "ms until the largest paint").toBeLessThanOrEqual(LARGEST_PAINT_MS);
    expect(Math.min(...runs.map((r) => r.blocked)), "ms that scripts block taps").toBeLessThanOrEqual(BLOCKED_MS);
  });
}

test("a list doesn't send the notes of its tasks to the browser", async ({ request }) => {
  const sql = postgres(demo.database, { max: 1 });
  const id = demo.paths.list.split("/").pop()!;
  const marker = "only-in-the-notes";
  await sql`update tasks set notes_md = ${marker}, updated_by = updated_by where list_id = ${id} and status <> 'done'`;
  await sql.end();
  const html = await (await request.get(demo.baseURL + demo.paths.list)).text();
  expect(html).toContain("task-row");
  expect(html).not.toContain(marker);
});

for (const screen of ["doc", "task"] as const) {
  test(`the history on a ${screen} uses the index, and doesn't read the whole log`, async ({ request }) => {
    const sql = postgres(demo.database, { max: 1 });
    const uses = async () => {
      const [row] = await sql`select idx_scan::int as n from pg_stat_user_indexes where indexrelname = 'activity_entity_id_idx'`;
      return row.n as number;
    };
    const before = await uses();
    // Postgres adds to its counters with a delay, so keep opening the page until it shows.
    // Many more than one, because what earlier tests did can also be counted late.
    await expect
      .poll(async () => {
        expect((await request.get(demo.baseURL + demo.paths[screen])).status()).toBe(200);
        return uses();
      }, { timeout: 20_000, intervals: [50] })
      .toBeGreaterThan(before + 50);
    await sql.end();
  });
}
