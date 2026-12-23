import { z } from "zod";
import type { Backlink } from "../repo/types";
import { uuid } from "./shared";

const backlinkSchema = z.strictObject({ type: z.enum(["task", "doc"]), id: uuid, number: z.int(), title: z.string() }) satisfies z.ZodType<Backlink>;

export const backlinksField = z
  .array(backlinkSchema)
  .describe("Tasks and docs whose text mentions this one, as #12, [[task:12]], [[doc:7]] or [[doc:Its title]]. A mention in a comment counts for its task");

export const linkComponents = { Backlink: backlinkSchema };
