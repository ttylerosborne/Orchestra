import { defineConfig } from "vitest/config";

// The restore drill. Apart from the unit tests, because it needs a Postgres, pg_dump and gpg.
export default defineConfig({ test: { include: ["tests/backup/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 } });
