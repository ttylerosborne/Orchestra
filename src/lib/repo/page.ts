// Cursor paging, the same for every list. A cursor holds the sort values of the last row on a page, so
// the next page carries on right after it, whatever was added or removed in the meantime.
import type postgres from "postgres";
import { db } from "../db";
import { ValidationError } from "./errors";

/** Without a limit, everything comes back. */
export type PageQuery = { limit?: number; cursor?: string };
export type Page<T> = { rows: T[]; next_cursor: string | null };

/**
 * An order for a list. Columns are SQL, never input: an expression that is never null, and its type.
 * The last one has to be unique, or rows that tie could be skipped. The name keeps a cursor from
 * being used with another order.
 */
export type Sort = { name: string; dir: "asc" | "desc"; columns: [expression: string, type: string][] };

type Fragment = postgres.PendingQuery<postgres.Row[]>;
/** Goes in the query: key as the last column, after at the end of the where, tail at the end. */
type Parts = { key: Fragment; after: Fragment; tail: Fragment };

function encode(sort: Sort, key: string[]) {
  return Buffer.from(JSON.stringify([sort.name, ...key])).toString("base64url");
}

const badCursor = () => new ValidationError("cursor isn't valid here. Use next_cursor from the previous page, with the same sort");

function decode(sort: Sort, cursor: string): string[] {
  let parts: unknown;
  try {
    parts = JSON.parse(Buffer.from(cursor, "base64url").toString());
  } catch {
    throw badCursor();
  }
  if (!Array.isArray(parts) || !parts.every((p) => typeof p === "string")) throw badCursor();
  const [name, ...key] = parts;
  if (name !== sort.name || key.length !== sort.columns.length) throw badCursor();
  return key;
}

export async function fetchPage<T extends object>(
  sort: Sort,
  { limit, cursor }: PageQuery,
  query: (parts: Parts) => Promise<(T & { page_key: string[] })[]>,
): Promise<Page<T>> {
  const sql = db();
  const values = cursor ? decode(sort, cursor) : null;
  const expressions = sort.columns.map(([e]) => e);
  // Text keeps every digit. JavaScript dates would drop the microseconds.
  const key = sql`${sql.unsafe(`array[${expressions.map((e) => `(${e})::text`).join(", ")}]`)} as page_key`;
  const after = values
    ? sql`and (${sql.unsafe(expressions.join(", "))}) ${sql.unsafe(sort.dir === "asc" ? ">" : "<")} (${values
        .map((v, i) => sql`${v}::text::${sql.unsafe(sort.columns[i][1])}`)
        .reduce((a, b) => sql`${a}, ${b}`)})`
    : sql``;
  const tail = sql`
    order by ${sql.unsafe(expressions.map((e) => `${e} ${sort.dir}`).join(", "))}
    ${limit ? sql`limit ${limit + 1}` : sql``}`;

  const found = await query({ key, after, tail }).catch((e) => {
    // Class 22 is a value that doesn't fit its type, which here can only be a cursor someone changed.
    if (values && typeof e?.code === "string" && e.code.startsWith("22")) throw badCursor();
    throw e;
  });
  const more = limit !== undefined && found.length > limit;
  const page = more ? found.slice(0, limit) : [...found];
  const next_cursor = more ? encode(sort, page[page.length - 1].page_key) : null;
  const rows = page.map((row) => {
    const { page_key, ...rest } = row;
    void page_key;
    return rest as unknown as T;
  });
  return { rows, next_cursor };
}
