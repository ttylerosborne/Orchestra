import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";
import { createAgent } from "./helpers";

test("Settings shows storage and database usage, and warns when files are nearly full", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Usage Bot");
  const read = async () => (await (await request.get("/api/v1/usage", { headers })).json()).usage;
  const before = await read();
  expect(before.database.used_bytes).toBeGreaterThan(0);
  expect(before.files.level).toBe("ok");

  await page.goto("/settings");
  const files = page.getByTestId("usage").filter({ hasText: "Files" });
  await expect(files).toContainText("of about 1 GB");
  await expect(page.getByTestId("usage").filter({ hasText: "Database" })).toContainText("of about 500 MB");
  await expect(files.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(before.files.percent));

  // A made-up 850 MB file, already removed, because removed files still take up room.
  const sql = postgres(TEST_DB, { max: 1 });
  try {
    await sql`
      insert into attachments (owner_type, owner_id, storage_path, filename, mime, size_bytes, uploaded_by, updated_by, deleted_at)
      select 'task', gen_random_uuid(), 'usage-test', 'big.pdf', 'application/pdf', 850000000, id, id, now() from actors where kind = 'human'`;
    const after = await read();
    expect(after.files.used_bytes).toBe(before.files.used_bytes + 850_000_000);
    expect(after.files.level).toBe("warning");
    await page.reload();
    await expect(files).toContainText("Getting full");
    await expect(files).toContainText(/Getting full\. 85\d(\.\d)? MB of about 1 GB \(85%\)/);
  } finally {
    await sql`delete from attachments where storage_path = 'usage-test'`;
    await sql.end();
  }
});

test("storage usage comes from Supabase's own list when it is there", async ({ page, request }) => {
  const { headers } = await createAgent(page, "Storage Bot");
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  try {
    // The two columns of Supabase's table that matter here.
    await sql.unsafe(`drop schema if exists storage cascade; create schema storage; create table storage.objects (name text, metadata jsonb);
      insert into storage.objects values ('a', '{"size": 900000000}'), ('unfinished', '{"size": 34}'), ('folder', null)`);
    const { usage } = await (await request.get("/api/v1/usage", { headers })).json();
    expect(usage.files.used_bytes).toBe(900_000_034);

    // A list that comes back empty doesn't hide the files Orchestra knows about.
    await sql`truncate storage.objects`;
    await sql`
      insert into attachments (owner_type, owner_id, storage_path, filename, mime, size_bytes, uploaded_by, updated_by)
      select 'task', gen_random_uuid(), 'usage-test-2', 'a.pdf', 'application/pdf', 5000, id, id from actors where kind = 'human'`;
    const again = await (await request.get("/api/v1/usage", { headers })).json();
    expect(again.usage.files.used_bytes).toBeGreaterThanOrEqual(5000);
  } finally {
    await sql`delete from attachments where storage_path = 'usage-test-2'`;
    await sql.unsafe("drop schema if exists storage cascade");
    await sql.end();
  }
});
