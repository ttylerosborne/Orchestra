import { expect, test } from "vitest";
import { z } from "zod";
import { loggedFailure, redact, routePattern } from "@/lib/failure";
import { NotFoundError, RateLimitError, ValidationError } from "@/lib/repo/errors";

const SECRET = "hunter2";

test.each([
  `invalid input syntax for type uuid: "${SECRET}"`,
  `"He said "${SECRET}" to me" is a subtask itself`,
  `Unexpected token 'h', "${SECRET}" is not valid JSON`,
  `Cannot read '${SECRET}' of it`,
  `failed on \`${SECRET}\``,
  `connect to postgres://user:${SECRET}@db.example.com/x failed`,
  `no user ${SECRET}@example.com`,
  `bad key orc_bot_${SECRET}abcdefghijklmnopqrstuvwxyz`,
])("takes out what a caller typed: %s", (text) => {
  expect(redact(text)).not.toContain(SECRET);
});

test("keeps the part that explains the problem", () => {
  expect(redact(`relation "attachments" does not exist`)).toBe(`relation "..." does not exist`);
  expect(redact("The file hasn't arrived. It can't be opened.")).toBe("The file hasn't arrived. It can't be opened.");
  expect(redact("word ".repeat(200))).toHaveLength(300);
});

test("a validation error keeps the field and the kind of problem, not the value or made-up names", () => {
  const schema = z.strictObject({ title: z.string().max(3), status: z.enum(["todo"]) });
  const { error } = schema.safeParse({ title: `${SECRET} long`, status: SECRET, [SECRET]: 1 });
  const logged = loggedFailure(error);
  expect(logged).toMatchObject({ status: 400, code: "invalid_request" });
  expect(logged.message).toBe("Failed validation: title (too_big), status (invalid_value), input (unrecognized_keys)");
  expect(logged).not.toHaveProperty("details");
});

test("known errors keep their status, and anything else is a 500 with its kind", () => {
  expect(loggedFailure(new NotFoundError("task not found"))).toEqual({ status: 404, code: "not_found", message: "task not found" });
  expect(loggedFailure(new ValidationError(`"${SECRET}" is wrong`)).message).toBe(`"..." is wrong`);
  expect(loggedFailure(new RateLimitError("Slow down", 5)).status).toBe(429);
  expect(loggedFailure(new SyntaxError(`Unexpected ${SECRET}`)).message).toBe("Body must be valid JSON");
  const db = Object.assign(new Error(`relation "x" does not exist`), { name: "PostgresError", code: "42P01" });
  expect(loggedFailure(db)).toEqual({ status: 500, code: "internal", message: `PostgresError 42P01: relation "..." does not exist` });
  expect(loggedFailure(SECRET).message).toBe("Error: not an error object");
});

test("an address becomes its pattern, without ids or the query", () => {
  expect(routePattern("GET", `http://x/api/v1/tasks/12/comments?q=${SECRET}`, { id: "12" })).toBe("GET /api/v1/tasks/:id/comments");
  expect(routePattern("GET", `http://x/api/v1/docs/${SECRET}%20x`, { id: `${SECRET} x` })).toBe("GET /api/v1/docs/:id");
  expect(routePattern("GET", `http://x/api/v1/docs/${SECRET}%20x`, { id: `${SECRET}%20x` })).toBe("GET /api/v1/docs/:id");
  expect(routePattern("POST", "http://x/api/v1/tasks")).toBe("POST /api/v1/tasks");
});
