// Turns the operations and their zod schemas into an OpenAPI 3.1 document.
import { z } from "zod";
import type { Operation, Operations } from "./types";

type Json = Record<string, unknown>;

const RESPONSE_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "Done, nothing to return",
  302: "Go to the Location header",
  400: "Something in the request is wrong",
  401: "Missing, invalid, expired or revoked key",
  404: "Not found, or deleted",
  409: "It conflicts with how things are now. The message says how",
  413: "The file is too big",
  415: "Not a file type Orchestra takes",
  429: "Over your limit of requests a minute, or of posts or questions an hour. Retry-After says how many seconds to wait",
  500: "Something went wrong",
  503: "File storage isn't set up",
};

const FILE_FORM = {
  type: "object",
  properties: { file: { type: "string", format: "binary" } },
  required: ["file"],
};

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);
const refTo = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const jsonContent = (name: string) => ({ "application/json": { schema: refTo(name) } });

/** Every failure an operation can answer with. */
export function errorStatuses(op: Operation): number[] {
  const all = [401, 429, 500, ...(op.errors ?? [])];
  if (op.ref) all.push(404);
  if (op.query || op.body) all.push(400);
  return [...new Set(all)].sort();
}

/** "format" already says uuid or date. Zod adds a long regex too, which doubles the size for the agents that read this. */
function dropLongPatterns(jsonSchema: { format?: string; pattern?: string }) {
  if (["uuid", "date", "date-time"].includes(jsonSchema.format ?? "")) delete jsonSchema.pattern;
}

/** Converts named schemas together, so one that uses another points to it instead of repeating it. */
function toComponents(named: Map<string, z.ZodType>, io: "input" | "output"): Record<string, Json> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of named) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, {
    io,
    uri: (id) => `#/components/schemas/${id}`,
    override: ({ jsonSchema }) => {
      dropLongPatterns(jsonSchema);
      // Responses can gain fields later, so clients shouldn't refuse ones they don't know.
      if (io === "output" && jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
    },
  });
  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => {
      const rest: Json = { ...schema };
      delete rest.$schema;
      delete rest.$id;
      return [name, rest];
    }),
  );
}

function queryParameters(query: z.ZodObject): Json[] {
  const { properties = {}, required = [] } = z.toJSONSchema(query, { io: "input", override: ({ jsonSchema }) => dropLongPatterns(jsonSchema) });
  return Object.entries(properties).map(([name, property]) => {
    const { description, ...schema } = property as Json;
    return { name, in: "query", required: required.includes(name), ...(description ? { description } : {}), schema };
  });
}

export function buildDocument(operations: Operations, components: Record<string, z.ZodType>) {
  const inputs = new Map<string, z.ZodType>();
  const outputs = new Map<string, z.ZodType>(Object.entries(components));
  const paths: Record<string, Json> = {};

  for (const [key, op] of Object.entries(operations) as [string, Operation][]) {
    const [method, route] = key.split(" ");
    const name = capitalize(op.id);

    const parameters: Json[] = [];
    if (op.ref) parameters.push({ name: "id", in: "path", required: true, description: op.ref, schema: { type: "string" } });
    if (op.query) parameters.push(...queryParameters(op.query));

    let requestBody: Json | undefined;
    if (op.body === "file") {
      requestBody = { required: true, content: { "multipart/form-data": { schema: FILE_FORM } } };
    } else if (op.body) {
      inputs.set(`${name}Body`, op.body);
      requestBody = { required: true, content: jsonContent(`${name}Body`) };
    }

    const responses: Record<string, Json> = {};
    const successes = Object.entries(op.success);
    for (const [status, schema] of successes) {
      const description = RESPONSE_TEXT[Number(status)];
      if (schema) {
        const responseName = `${name}Response${successes.length > 1 ? status : ""}`;
        outputs.set(responseName, schema);
        responses[status] = { description, content: jsonContent(responseName) };
      } else {
        const headers = { Location: { description: "A link that works for a minute", schema: { type: "string" } } };
        responses[status] = { description, ...(status === "302" ? { headers } : {}) };
      }
    }
    for (const status of errorStatuses(op)) {
      responses[status] = { description: RESPONSE_TEXT[status], content: jsonContent("Error") };
    }

    (paths[route.replace(/:(\w+)/g, "{$1}")] ??= {})[method.toLowerCase()] = {
      operationId: op.id,
      tags: [op.tag],
      summary: op.summary,
      ...(op.description ? { description: op.description } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Orchestra agent API",
      version: "1",
      description: "Tasks, docs, files and messages that Tyler and his agents share. Every change records whose key made it.",
    },
    servers: [{ url: "/" }],
    security: [{ agentKey: [] }],
    tags: [...new Set(Object.values(operations).map((op) => op.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { agentKey: { type: "http", scheme: "bearer", description: "An agent key from Settings" } },
      schemas: { ...toComponents(outputs, "output"), ...toComponents(inputs, "input") },
    },
  };
}
