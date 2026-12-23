import { expect, test } from "vitest";
import { isTyping, matchCommands, pathId } from "@/lib/palette";

test("a key pressed in a field is typing, so one-key shortcuts stay out of the way", () => {
  expect(isTyping({ tagName: "TEXTAREA" })).toBe(true);
  expect(isTyping({ tagName: "INPUT" })).toBe(true);
  expect(isTyping({ tagName: "INPUT", type: "search" })).toBe(true);
  expect(isTyping({ tagName: "INPUT", type: "date" })).toBe(true);
  expect(isTyping({ tagName: "SELECT" })).toBe(true);
  expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
});

test("a key pressed on a button, a checkbox, a link or the page is not typing", () => {
  expect(isTyping(null)).toBe(false);
  expect(isTyping({ tagName: "BODY" })).toBe(false);
  expect(isTyping({ tagName: "A" })).toBe(false);
  expect(isTyping({ tagName: "BUTTON" })).toBe(false);
  expect(isTyping({ tagName: "INPUT", type: "checkbox" })).toBe(false);
  expect(isTyping({ tagName: "INPUT", type: "SUBMIT" })).toBe(false);
});

const commands = [
  { id: "new-task", label: "New task", keywords: "add create todo" },
  { id: "new-doc", label: "New doc", keywords: "add create document" },
  { id: "go-feed", label: "Go to Feed", keywords: "chat" },
  { id: "list-1", label: "House + Vehicles" },
];
const ids = (q: string) => matchCommands(q, commands).map((c) => c.id);

test("an empty query keeps every command, in order", () => {
  expect(ids("")).toEqual(["new-task", "new-doc", "go-feed", "list-1"]);
  expect(ids("   ")).toEqual(["new-task", "new-doc", "go-feed", "list-1"]);
});

test("commands match on every typed word, in the label or the keywords, whatever the case", () => {
  expect(ids("new")).toEqual(["new-task", "new-doc"]);
  expect(ids("NEW ta")).toEqual(["new-task"]);
  expect(ids("task new")).toEqual(["new-task"]);
  expect(ids("create")).toEqual(["new-task", "new-doc"]);
  expect(ids("chat")).toEqual(["go-feed"]);
  expect(ids("veh")).toEqual(["list-1"]);
  expect(ids("+")).toEqual(["list-1"]);
  expect(ids("new zebra")).toEqual([]);
});

test("the list or task a path is about", () => {
  const id = "0b9f6a52-3c1d-4e8f-9a7b-2d4c6e8f0a1b";
  expect(pathId(`/lists/${id}`, "lists")).toBe(id);
  expect(pathId(`/tasks/${id}`, "tasks")).toBe(id);
  expect(pathId(`/tasks/${id}`, "lists")).toBeNull();
  expect(pathId("/lists", "lists")).toBeNull();
  expect(pathId(`/lists/${id}/extra`, "lists")).toBeNull();
  expect(pathId("/lists/not-an-id", "lists")).toBeNull();
});
