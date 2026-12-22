// Every endpoint under /api/v1 gets the same checks. To add one, describe it in src/lib/openapi
// and give it an entry in contract/cases.ts. Behavior that only one endpoint has belongs in its own spec.
import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { operations, type OperationKey } from "@/lib/openapi";
import type { Operation } from "@/lib/openapi/types";
import { cases } from "./contract/cases";
import { expectError, expectSuccess, isWrite, Maker, send, watchHistory, type Agent, type Call } from "./contract/harness";
import { createAgent } from "./helpers";

const MISSING_IDS = ["00000000-0000-4000-8000-000000000000", "999999", "9".repeat(40), "not-an-id", "-".repeat(36)];

let api: APIRequestContext;
let sql: postgres.Sql;
let make: Maker;
let caller: Agent;
let revoked: Agent;

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  // Signed out, so the owner's cookie can't be what lets a call through.
  api = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });

  const page = await browser.newPage({ baseURL, storageState: "tests/e2e/.auth/owner.json" });
  caller = await createAgent(page, "Contract Caller");
  const setup = await createAgent(page, "Contract Setup");
  revoked = await createAgent(page, "Contract Revoked");
  expect((await api.get("/api/v1/me", { headers: revoked.headers })).status(), "the key works before it is revoked").toBe(200);
  await page.goto("/settings");
  const row = page.getByTestId("agent-row").filter({ hasText: `@${revoked.handle}` });
  await row.getByRole("button", { name: "Revoke key" }).click();
  await expect(row).toContainText("No active key");
  await page.close();

  make = new Maker(api, setup, caller);
});

test.afterAll(async () => {
  await api?.dispose();
  await sql?.end();
});

for (const key of Object.keys(operations) as OperationKey[]) {
  const op: Operation = operations[key];
  const entry = cases[key];

  test.describe(key, () => {
    test("works with a valid key", async () => {
      const call = await entry.call(make);
      const newHistory = await watchHistory(sql);
      await expectSuccess(await send(api, key, call, caller.headers), op, entry.status);

      const expected = "history" in entry ? entry.history : [];
      expect(await newHistory()).toEqual(expected.map((what) => ({ what, handle: caller.handle, via: "api" })));
    });

    test("turns away a missing, made-up or revoked key and changes nothing", async () => {
      const call = await entry.call(make);
      const newHistory = await watchHistory(sql);
      await expectError(await send(api, key, call), 401, "unauthorized", "no key");
      await expectError(await send(api, key, call, { authorization: "Bearer orc_nope_123" }), 401, "unauthorized", "made-up key");
      await expectError(await send(api, key, call, revoked.headers), 401, "unauthorized", "revoked key");
      expect(await newHistory()).toEqual([]);
    });

    if (op.ref) {
      test("answers 404 for something that isn't there", async () => {
        const call = await entry.call(make);
        for (const id of MISSING_IDS) {
          await expectError(await send(api, key, { ...call, id }, caller.headers), 404, "not_found", `id ${id}`);
        }
      });
    }

    if (op.query || op.body) {
      test("answers 400 for bad input and changes nothing", async () => {
        expect(entry.invalid?.length, "give this endpoint at least one invalid call").toBeGreaterThan(0);
        const call = await entry.call(make);
        const newHistory = await watchHistory(sql);
        const bad: Call[] = entry.invalid!;
        for (const change of bad) {
          const label = JSON.stringify(change.query ?? change.data ?? change.file?.name ?? "no file");
          await expectError(await send(api, key, { ...call, ...change }, caller.headers), 400, ["invalid_request", "invalid_file"], label);
        }
        if (op.body && op.body !== "file") {
          const headers = { ...caller.headers, "content-type": "application/json" };
          await expectError(await send(api, key, { ...call, data: Buffer.from("{oops") }, headers), 400, "invalid_json", "broken JSON");
        }
        if (isWrite(key)) expect(await newHistory()).toEqual([]);
      });
    }
  });
}

test("GET /api/v1 lists exactly the endpoints that are described", async () => {
  const { endpoints } = await (await api.get("/api/v1", { headers: caller.headers })).json();
  expect(Object.keys(endpoints).sort()).toEqual(Object.keys(operations).sort());
});
