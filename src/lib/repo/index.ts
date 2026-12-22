// The one data layer. The web UI, the REST API and (later) the MCP server all call these,
// so every write is attributed to an actor the same way.
// One file per area. Import from "@/lib/repo", not from the files inside it.
export * from "./types";
export * from "./errors";
export { createAgent, getOwner, listAgents, revokeAgentKeys, rotateAgentKey } from "./actors";
export { actorForApiKey, attemptLogin } from "./auth";
export { createList, getList, listLists, updateList } from "./lists";
export { createTask, deleteTask, getTask, listDeletedTasks, listTasks, restoreTask, shiftDate, todayView, updateTask } from "./tasks";
export { addComment, listComments } from "./comments";
export { acknowledgeMention, listInbox, listMessages, postMessage } from "./messages";
export { attachmentIds, deleteFile, fileDownloadUrl, finishUpload, getFile, listFiles, startUpload, uploadFile } from "./files";
export { createDoc, deleteDoc, getDoc, listDocs, restoreDoc, updateDoc, upsertDoc } from "./docs";
export { listActivity } from "./activity";
export { listChanges } from "./changes";
