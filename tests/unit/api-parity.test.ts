import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { operations } from "@/lib/openapi";

// Anything Tyler can do on a screen, the API can do too: agents use it now, and the iPhone app will.
// Every server action is here with the endpoint that does the same. The test fails until a new one is added.
const ENDPOINT: Record<string, string> = {
  createListAction: "POST /api/v1/lists",
  renameListAction: "PATCH /api/v1/lists/:id",
  colorListAction: "PATCH /api/v1/lists/:id",
  reorderListAction: "PATCH /api/v1/lists/:id",
  archiveListAction: "PATCH /api/v1/lists/:id",
  restoreListAction: "PATCH /api/v1/lists/:id",
  createTaskAction: "POST /api/v1/tasks",
  updateTaskAction: "PATCH /api/v1/tasks/:id",
  reorderTaskAction: "PATCH /api/v1/tasks/:id",
  setParentAction: "PATCH /api/v1/tasks/:id",
  toggleDoneAction: "PATCH /api/v1/tasks/:id",
  deleteTaskAction: "DELETE /api/v1/tasks/:id",
  releaseTaskAction: "POST /api/v1/tasks/:id/release", // Tyler can release any claim, an agent only its own.
  restoreTaskAction: "POST /api/v1/tasks/:id/restore",
  addCommentAction: "POST /api/v1/tasks/:id/comments",
  createDocAction: "POST /api/v1/docs",
  updateDocAction: "PATCH /api/v1/docs/:id",
  saveDocBodyAction: "PUT /api/v1/docs/:id/body",
  restoreDocVersionAction: "PATCH /api/v1/docs/:id",
  deleteDocAction: "DELETE /api/v1/docs/:id",
  postMessageAction: "POST /api/v1/messages",
  // Also /docs/:id/files/upload-url, for a file on a doc.
  startUploadAction: "POST /api/v1/tasks/:id/files/upload-url",
  finishUploadAction: "POST /api/v1/files",
  deleteFileAction: "DELETE /api/v1/files/:id",
};

// Only for Tyler, signed in. An agent's key must never be able to make, change or revoke keys,
// lift the limits that stop agents from running away, or choose where its messages are sent.
// It also must not decide what he has read, answer a question for him, or add a device that gets what is sent to him.
const OWNER_ONLY = ["login", "logout", "signOutEverywhereAction", "saveAgentKeyExpiryAction", "createAgentAction", "rotateAgentKeyAction", "revokeAgentKeysAction", "saveAgentLimitsAction", "setAgentsPausedAction", "saveAgentTriggerAction", "webhookSecretAction", "sendTestWebhookAction", "setAgentPausedAction", "markRepliesReadAction", "answerRequestAction", "addPushDeviceAction", "removePushDeviceAction", "saveNotificationSettingsAction", "sendTestNotificationAction"];

test("every screen action has an endpoint that does the same", () => {
  const source = readFileSync("src/app/actions.ts", "utf8");
  const actions = [...source.matchAll(/^export async function (\w+)/gm)].map((m) => m[1]);
  expect(actions.length).toBeGreaterThan(0);
  expect([...Object.keys(ENDPOINT), ...OWNER_ONLY].sort()).toEqual(actions.sort());
  for (const endpoint of Object.values(ENDPOINT)) expect(Object.keys(operations)).toContain(endpoint);
});
