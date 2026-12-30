import { z } from "zod";
import { paging } from "./paging";

export const REQUEST_KINDS = ["decide", "review", "answer"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_STATUSES = ["open", "answered", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const ABOUT_TYPES = ["task", "doc", "message"] as const;
export type AboutType = (typeof ABOUT_TYPES)[number];

/** Offered when an agent doesn't name its own. */
export const DEFAULT_CHOICES: Record<RequestKind, string[]> = {
  decide: ["Yes", "No"],
  review: ["Approve", "Needs changes"],
  answer: [],
};

/** Line breaks, control characters and ones that change the reading direction. A button wouldn't show them, and the choice he taps is posted as his words. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

export const requestCreateSchema = z
  .object({
    kind: z
      .enum(REQUEST_KINDS)
      .describe("decide: pick one of the choices. review: look at the task, doc or message and approve it or not. answer: anything else, which the owner answers in their own words"),
    question: z.string().trim().min(1).max(1000).describe("One question, in plain words that make sense on their own"),
    choices: z
      .array(z.string().trim().min(1).max(60).refine((c) => !HIDDEN.test(c), "a choice must be one line of plain text"))
      .min(2)
      .max(6)
      .refine((all) => new Set(all.map((c) => c.toLowerCase())).size === all.length, "each choice must be different")
      .optional()
      .describe("What the owner can tap. Left out, decide offers Yes and No, and review offers Approve and Needs changes. Not for answer"),
    about_type: z.enum(ABOUT_TYPES).describe("What the question is about"),
    about_id: z.string().trim().min(1).max(40).describe("The number or uuid of the task or doc, or the uuid of the message"),
  })
  .refine((r) => r.kind !== "answer" || !r.choices, { path: ["choices"], message: "an answer is in the owner's own words. Use kind decide to offer choices" });
export type RequestCreate = z.infer<typeof requestCreateSchema>;

export const requestQuerySchema = z.object({
  status: z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(REQUEST_STATUSES)).min(1))
    .optional()
    .describe(`One or more of ${REQUEST_STATUSES.join(", ")}, comma separated. Only open ones if left out`),
  from: z.enum(["me", "everyone"]).default("me").describe("Whose questions: your own, or those of every agent"),
  ...paging(50, 200),
});
export type RequestQuery = z.infer<typeof requestQuerySchema>;

export const requestAnswerSchema = z.object({ id: z.uuid(), answer: z.string().trim().min(1).max(2000) });
