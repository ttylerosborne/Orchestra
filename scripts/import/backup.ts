// Reads the folder that scripts/scrub.py in the private backup repo writes (its data/ folder).
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { hasSecrets, secretsIn } from "./secrets";

// Only what the import uses, and loose, because ClickUp adds fields as it likes.
const id = z.union([z.string(), z.number()]).transform(String);
const ms = z.union([z.string(), z.number()]).transform(Number).pipe(z.number().int());
const user = z.object({ id, username: z.string().nullish() }).nullish();
const items = <T extends z.ZodType>(of: T) => z.array(of).nullish().transform((v) => v ?? []);

const run = z.looseObject({ text: z.string().nullish(), type: z.string().nullish(), attributes: z.record(z.string(), z.unknown()).nullish() });
const comment = z.object({ id, comment: items(run), comment_text: z.string().nullish(), user, date: ms });
type CheckItem = { name?: string | null; resolved?: boolean | null; children?: CheckItem[] | null };
const checkItem: z.ZodType<CheckItem> = z.lazy(() => z.object({ name: z.string().nullish(), resolved: z.boolean().nullish(), children: z.array(checkItem).nullish() }));

const task = z.object({
  id,
  name: z.string(),
  markdown_description: z.string().nullish(),
  text_content: z.string().nullish(),
  description: z.string().nullish(),
  status: z.object({ status: z.string(), type: z.string().nullish() }),
  orderindex: z.union([z.string(), z.number()]).nullish(),
  date_created: ms,
  date_updated: ms.nullish(),
  date_closed: ms.nullish(),
  date_done: ms.nullish(),
  due_date: ms.nullish(),
  start_date: ms.nullish(),
  time_estimate: z.number().nullish(),
  archived: z.boolean().nullish(),
  creator: user,
  assignees: items(z.object({ id, username: z.string().nullish() })),
  tags: items(z.object({ name: z.string() })),
  parent: id.nullish(),
  priority: z.object({ priority: z.string() }).nullish(),
  list: z.object({ id }),
  locations: items(z.object({ id, name: z.string().nullish() })),
  url: z.string().nullish(),
  checklists: items(z.object({ name: z.string().nullish(), items: items(checkItem) })),
  custom_fields: items(z.object({ name: z.string(), type: z.string(), type_config: z.looseObject({}).nullish(), value: z.unknown().optional() })),
  dependencies: items(z.object({ task_id: id, depends_on: id })),
  linked_tasks: items(z.object({ task_id: id, link_id: id })),
  comments: items(comment.extend({ replies: items(comment) })),
});
const list = z.object({ id, name: z.string(), archived: z.boolean().nullish() });
const manifest = z.object({
  lists: z.array(z.object({ id, name: z.string(), folder: z.string().nullish(), tasks: z.number(), comments: z.number(), replies: z.number() })),
  failures: items(z.record(z.string(), z.unknown())),
});

export type Run = z.infer<typeof run>;
export type ClickUpComment = z.infer<typeof comment>;
export type ClickUpTask = z.infer<typeof task>;
export type ClickUpUser = z.infer<typeof user>;
export type Backup = {
  manifest: z.infer<typeof manifest>;
  lists: (z.infer<typeof list> & { tasks: ClickUpTask[] })[];
};

function parse<T>(schema: z.ZodType<T>, json: unknown, file: string): T {
  const result = schema.safeParse(json);
  if (result.success) return result.data;
  // Says where, never what, because the file holds private text.
  const { path: at, code } = result.error.issues[0];
  throw new Error(`${file} doesn't look like the backup's format: ${at.join(".") || "the whole file"} (${code})`);
}

const TEXT_FILES = new Set(".txt .md .html .htm .csv .json .eml .xml .yml .yaml .env .js .ts .py .sh .log .ics .svg".split(" "));

/** Reads and checks the whole backup. Stops if any of it still holds something that looks like a password or key. */
export async function readBackup(dir: string): Promise<Backup> {
  if (!existsSync(path.join(dir, "manifest.json"))) throw new Error(`There is no manifest.json in ${dir}. Give the data folder of the backup.`);
  // scrub.py writes this next to the raw copy only.
  if (existsSync(path.join(dir, "review.md"))) throw new Error("This is the raw export, which still has passwords in it. Give the cleaned data folder instead.");
  const unclean: string[] = [];
  const read = async (...parts: string[]) => {
    const file = path.join(...parts);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path.join(dir, file), "utf8"));
    } catch (e) {
      if (e instanceof SyntaxError) throw new Error(`${file} is not valid JSON`);
      throw e;
    }
    if (hasSecrets(json)) unclean.push(file);
    return [json, file] as const;
  };

  const backup: Backup = { manifest: parse(manifest, ...(await read("manifest.json"))), lists: [] };
  const root = path.join(dir, "tasks");
  const folders = existsSync(root) ? (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()) : [];
  for (const folder of folders.map((d) => d.name).sort()) {
    const files = (await readdir(path.join(root, folder), { withFileTypes: true })).filter((f) => f.isFile() && f.name.endsWith(".json")).map((f) => f.name);
    if (!files.includes("_list.json")) throw new Error(`tasks/${folder} has no _list.json`);
    const tasks: ClickUpTask[] = [];
    for (const name of files.sort()) if (name !== "_list.json") tasks.push(parse(task, ...(await read("tasks", folder, name))));
    backup.lists.push({ ...parse(list, ...(await read("tasks", folder, "_list.json"))), tasks });
  }
  // Not imported, but a raw export that was never cleaned may show it only here.
  const others = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(dir, path.join(f.parentPath, f.name)));
  for (const file of others) {
    if (file === "manifest.json" || /^tasks\/[^/]+\/[^/]+\.json$/.test(file) || !TEXT_FILES.has(path.extname(file).toLowerCase())) continue;
    const text = await readFile(path.join(dir, file), "utf8");
    let json: unknown;
    if (file.endsWith(".json") && !/(^|\/)files\//.test(file)) {
      try {
        json = JSON.parse(text);
      } catch {} // then it is read as text
    }
    if (json === undefined ? secretsIn(text).size : hasSecrets(json)) unclean.push(file);
  }
  if (unclean.length) {
    const some = unclean.slice(0, 20).join("\n  ");
    throw new Error(
      `${unclean.length} files still have something in them that looks like a password or key, so nothing is imported. Run scrub.py again, and take out by hand what it leaves.\n  ${some}${unclean.length > 20 ? "\n  ..." : ""}`,
    );
  }
  return backup;
}
