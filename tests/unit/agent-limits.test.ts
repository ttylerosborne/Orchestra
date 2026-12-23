import { expect, test } from "vitest";
import { agentLimitsSchema } from "@/lib/schemas";

const parse = (posts_per_hour: unknown) => agentLimitsSchema.safeParse({ posts_per_hour, triggers_per_hour: "30" });

test("takes whole numbers from 1 to 1000, as a form sends them", () => {
  expect(parse("1").data).toEqual({ posts_per_hour: 1, triggers_per_hour: 30 });
  expect(parse("1000").success).toBe(true);
});

test.each([
  ["0", "The lowest limit is 1"],
  ["1001", "The highest limit is 1000"],
  ["2.5", "Enter a whole number"],
  ["lots", "Enter a number"],
  [undefined, "Enter a number"],
])("refuses %s", (value, message) => {
  expect(parse(value).error?.issues[0].message).toBe(message);
});
