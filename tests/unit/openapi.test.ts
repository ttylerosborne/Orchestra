import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Validator } from "@seriousme/openapi-schema-validator";
import { expect, test } from "vitest";
import { openApiDocument, operations } from "@/lib/openapi";
import type { Operation } from "@/lib/openapi/types";

const API_DIR = path.resolve(__dirname, "../../src/app/api/v1");
const entries = Object.entries(operations) as [string, Operation][];

/** Every method that a route file under /api/v1 really exports, as "GET /api/v1/tasks/:id". */
function routesInCode(): string[] {
  return readdirSync(API_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => /(^|[\\/])route\.tsx?$/.test(file))
    .flatMap((file) => {
      const dir = path.dirname(file).split(path.sep).join("/");
      const url = `/api/v1${dir === "." ? "" : `/${dir}`}`.replace(/\[(\w+)\]/g, ":$1");
      const code = readFileSync(path.join(API_DIR, file), "utf8");
      const methods = [...code.matchAll(/^export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b/gm)].map((m) => m[1]);
      expect(methods, `${file} exports no method this test can read`).not.toEqual([]);
      return methods.map((method) => `${method} ${url}`);
    });
}

test("every route is described, and everything described is a route", () => {
  expect(Object.keys(operations).sort()).toEqual(routesInCode().sort());
});

test("the description is valid OpenAPI 3.1", async () => {
  const validator = new Validator();
  const result = await validator.validate(structuredClone(openApiDocument()));
  expect(result.errors ?? []).toEqual([]);
  expect(result.valid).toBe(true);
  expect(validator.version).toBe("3.1");
});

test("every $ref in the description points at something", () => {
  const doc = openApiDocument();
  const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]);
  expect(refs.length).toBeGreaterThan(0);
  for (const ref of new Set(refs)) {
    expect(ref).toMatch(/^#\/components\/schemas\//);
    expect(Object.keys(doc.components.schemas)).toContain(ref.split("/").pop());
  }
});

test("operation ids are unique, and :id is explained wherever a path has one", () => {
  const ids = entries.map(([, op]) => op.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const [key, op] of entries) expect(Boolean(op.ref), key).toBe(key.includes(":id"));
});

test("query parameters, bodies and responses come from the real schemas", () => {
  const { paths, components } = openApiDocument();
  const get = paths["/api/v1/tasks"].get as { parameters: { name: string; schema: unknown }[] };
  expect(get.parameters.map((p) => p.name)).toEqual(Object.keys((operations["GET /api/v1/tasks"] as Operation).query!.shape));
  expect(get.parameters.find((p) => p.name === "limit")!.schema).toEqual({ type: "integer", minimum: 1, maximum: 500, default: 200 });
  expect(get.parameters.find((p) => p.name === "list_id")!.schema).toEqual({ type: "string", format: "uuid" });

  expect(components.schemas.CreateTaskBody).toMatchObject({ required: ["title"], properties: { title: { type: "string", maxLength: 500 } } });
  expect(components.schemas.CreateTaskResponse).toMatchObject({ properties: { task: { $ref: "#/components/schemas/Task" } } });
});
