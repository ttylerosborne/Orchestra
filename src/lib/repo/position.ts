// Manual ordering, shared by tasks and lists. Internal to the repo folder.
import type { TransactionSql } from "postgres";
import { ValidationError } from "./errors";

/**
 * The position that puts a row right after one of its siblings (or first, for null).
 * Pass the siblings in order, without the row being moved. They get spread out if the gap is too small.
 */
export async function positionAfter(
  sql: TransactionSql,
  actorId: string,
  table: "tasks" | "lists",
  siblings: readonly { id: string; position: number }[],
  afterId: string | null,
  notFound: string,
): Promise<number> {
  const index = afterId === null ? -1 : siblings.findIndex((s) => s.id === afterId);
  if (afterId !== null && index === -1) throw new ValidationError(notFound);
  const prev = siblings[index];
  const next = siblings[index + 1];
  if (!prev) return next ? next.position - 1 : 0;
  if (!next) return prev.position + 1;
  const middle = (prev.position + next.position) / 2;
  if (prev.position < middle && middle < next.position) return middle;
  await sql`
    update ${sql(table)} t set position = s.i, updated_by = ${actorId}
    from unnest(${siblings.map((s) => s.id)}::uuid[]) with ordinality as s(id, i)
    where t.id = s.id`;
  return index + 1.5; // ordinality starts at 1
}
