import { execFileSync } from "node:child_process";
import postgres from "postgres";
import { TEST_DB } from "../../playwright.config";

// Fresh schema for every run, built by the same migration script production uses.
export default async function globalSetup() {
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await sql.end();
  execFileSync("node", ["scripts/migrate.mjs"], { env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: "inherit" });
}
