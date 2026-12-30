import { expect, it } from "vitest";
import { requestCreateSchema } from "@/lib/schemas";

const accepts = (choice: string) => requestCreateSchema.safeParse({ kind: "decide", question: "Which?", choices: [choice, "No"], about_type: "task", about_id: "1" }).success;

it.each(["Yes", "Sí, mañana", "👩‍💻 Later", "50% / $20"])("takes the choice %s", (choice) => expect(accepts(choice)).toBe(true));

it.each(["Yes\nand more", "Yes\rand more", "Yes\u2028and more", "Yes\u0085and more", "Yes\tand more", "Yes \u202eon"])("refuses a choice that a button wouldn't show as it is: %j", (choice) =>
  expect(accepts(choice)).toBe(false));
