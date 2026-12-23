// The one data layer. The web UI, the REST API and (later) the MCP server all call these,
// so every write is attributed to an actor the same way.
// One file per area. Import from "@/lib/repo", not from the files inside it.
export * from "./types";
export * from "./errors";
export { createAgent, getOwner, listAgents, revokeAgentKeys, rotateAgentKey } from "./actors";
export { actorForApiKey, attemptLogin } from "./auth";
export { createList, getList, listLists, updateList } from "./lists";
export {
  createTask,
  deleteTask,
  getTask,
  listDeletedTasks,
  listTasks,
  restoreTask,
  shiftDate,
  suggestTasks,
  todayView,
  updateTask,
} from "./tasks";
export { addComment, listComments } from "./comments";
export { acknowledgeMention, listInbox, listMessages, listThreads, postMessage } from "./messages";
export { deliverDueWebhooks, isCronKey } from "./webhooks";
export { attachmentIds, deleteFile, fileDownloadUrl, finishUpload, getFile, listFiles, startUpload, uploadFile } from "./files";
export {
  createDoc,
  deleteDoc,
  getDoc,
  getDocVersion,
  listDocHistory,
  listDocs,
  restoreDoc,
  saveDocBody,
  updateDoc,
  upsertDoc,
} from "./docs";
export { search } from "./search";
export { getUsage } from "./usage";
export { listActivity } from "./activity";
