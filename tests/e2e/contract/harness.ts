// What every endpoint is checked for. The endpoints themselves are listed in cases.ts.
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import type postgres from "postgres";
import type { OperationKey } from "@/lib/openapi";
import type { Operation } from "@/lib/openapi/types";
import { errorSchema } from "@/lib/openapi/shared";
import { unique } from "../helpers";

export type Agent = { handle: string; headers: Record<string, string> };

/** What one call sends. Add an id when the path has :id. */
export type Call = {
  id?: string | number;
  query?: Record<string, string>;
  data?: unknown;
  file?: { name: string; buffer: Buffer };
};

type Case = {
  /** Makes whatever the endpoint needs, and returns a call that should work. */
  call: (make: Maker) => Promise<Call> | Call;
  /** Changes to that call that should each get a 400. */
  invalid?: Call[];
  /** Expected status, for the few endpoints that have more than one good one. */
  status?: number;
};
type WriteCase = Case & {
  /** The history rows the call should add, as "task updated". Use [] only if it saves nothing. */
  history: string[];
};
/** One entry per endpoint. TypeScript complains if one is missing, or if a write doesn't say what history it leaves. */
export type Cases = { [K in OperationKey]: K extends `GET ${string}` ? Case : WriteCase };

/** Sets up records as a different agent from the one being tested, so history can't pass by accident. */
export class Maker {
  constructor(
    readonly request: APIRequestContext,
    readonly setup: Agent,
    /** The agent that the call under test runs as. */
    readonly caller: Agent,
    /** They take turns, because an agent can wake another one only 3 times an hour. */
    private readonly mentioners: Agent[],
  ) {}

  async post(path: string, options: Parameters<APIRequestContext["post"]>[1], as = this.setup) {
    const res = await this.request.post(path, { headers: as.headers, ...options });
    expect(res.ok(), `setup: POST ${path} gave ${res.status()}`).toBe(true);
    return res.json();
  }

  async list(): Promise<{ id: string }> {
    return (await this.post("/api/v1/lists", { data: { name: unique("Contract") } })).list;
  }
  async task(extra: object = {}): Promise<{ id: string; number: number }> {
    return (await this.post("/api/v1/tasks", { data: { title: unique("Contract task"), ...extra } })).task;
  }
  async doc(): Promise<{ id: string; number: number; title: string }> {
    return (await this.post("/api/v1/docs", { data: { title: unique("Contract doc"), body_md: "Before" } })).doc;
  }
  async file(on: "task" | "doc" = "task"): Promise<{ id: string; owner_id: string }> {
    const { id } = await this[on]();
    const multipart = { file: { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") } };
    return (await this.post(`/api/v1/${on}s/${id}/files`, { multipart })).file;
  }
  /** A question to the owner, from the agent under test unless another is given. */
  async ask(as = this.caller): Promise<{ id: string }> {
    const { id } = await this.task();
    return (await this.post("/api/v1/requests", { data: { kind: "decide", question: "Go ahead?", about_type: "task", about_id: id } }, as)).request;
  }
  /** A message to the agent under test, so it lands in that agent's inbox. */
  async mention(): Promise<{ id: string; mentions: { id: string }[] }> {
    const from = this.mentioners.shift()!;
    this.mentioners.push(from);
    const { message } = await this.post("/api/v1/messages", { data: { body_md: `Hello @${this.caller.handle}` } }, from);
    expect(message.mentions[0].status, "setup: add a mentioner if the guard rails held this").toBe("pending");
    return message;
  }
}

export const isWrite = (key: string) => !key.startsWith("GET ");

export function send(request: APIRequestContext, key: string, call: Call, headers: Record<string, string> = {}) {
  const [method, route] = key.split(" ");
  return request.fetch(route.replace(":id", encodeURIComponent(String(call.id))), {
    method,
    headers,
    params: call.query,
    maxRedirects: 0,
    ...(call.file ? { multipart: { file: { ...call.file, mimeType: "application/octet-stream" } } } : {}),
    ...(call.data !== undefined ? { data: call.data } : {}),
  });
}

/** Status, type and shape of a good answer, against the API description. */
export async function expectSuccess(res: APIResponse, op: Operation, status?: number) {
  const described = Object.keys(op.success).map(Number);
  const expected = status ?? described[0];
  expect(described, "the expected status is described").toContain(expected);
  expect(res.status(), await describeBody(res)).toBe(expected);

  const schema = op.success[expected as keyof Operation["success"]];
  if (!schema) {
    expect((await res.body()).length).toBe(0);
    if (expected === 302) expect(res.headers().location).toBeTruthy();
    return;
  }
  expect(res.headers()["content-type"]).toContain("application/json");
  expect(res.headers()["cache-control"]).toBe("no-store");
  const body = await res.json();
  expect(schema.safeParse(body).error?.issues ?? [], "the response matches its description").toEqual([]);
  for (const [name, value] of Object.entries(body)) {
    if (Array.isArray(value)) expect(value.length, `"${name}" is empty, so its rows were not checked. Make one in the call`).toBeGreaterThan(0);
  }
}

/** Every failure looks the same: { error: { code, message, details? } }. */
export async function expectError(res: APIResponse, status: number, code: string | string[], label: string) {
  expect(res.status(), `${label}: ${await describeBody(res)}`).toBe(status);
  const body = await res.json();
  expect(errorSchema.safeParse(body).error?.issues ?? [], label).toEqual([]);
  expect([code].flat(), label).toContain(body.error.code);
}

async function describeBody(res: APIResponse) {
  return (await res.body()).toString("utf8").slice(0, 300);
}

/** Reads history straight from the database, because not every kind of record has an activity endpoint. */
export async function watchHistory(sql: postgres.Sql) {
  const [{ last }] = await sql<{ last: number }[]>`select coalesce(max(id), 0)::int as last from activity_log`;
  return () => sql<{ what: string; handle: string; via: string }[]>`
    select g.entity_type || ' ' || g.action as what, a.handle, g.via
    from activity_log g join actors a on a.id = g.actor_id
    where g.id > ${last} order by g.id`;
}
