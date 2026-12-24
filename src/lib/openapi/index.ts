// The API described once, one file per area. GET /api/v1/openapi.json is built from this, and the
// contract tests check the real API against it. A new area gets a file here and a line in both lists.
import { changeComponents, changeOperations } from "./changes";
import { docComponents, docOperations } from "./docs";
import { buildDocument } from "./document";
import { fileComponents, fileOperations } from "./files";
import { linkComponents } from "./links";
import { listComponents, listOperations } from "./lists";
import { messageComponents, messageOperations } from "./messages";
import { metaOperations } from "./meta";
import { requestComponents, requestOperations } from "./requests";
import { searchComponents, searchOperations } from "./search";
import { sharedComponents } from "./shared";
import { taskComponents, taskOperations } from "./tasks";
import { usageComponents, usageOperations } from "./usage";

export const operations = {
  ...metaOperations,
  ...listOperations,
  ...taskOperations,
  ...fileOperations,
  ...docOperations,
  ...messageOperations,
  ...requestOperations,
  ...searchOperations,
  ...changeOperations,
  ...usageOperations,
};
export type OperationKey = keyof typeof operations;

const components = {
  ...sharedComponents,
  ...listComponents,
  ...taskComponents,
  ...fileComponents,
  ...docComponents,
  ...linkComponents,
  ...messageComponents,
  ...requestComponents,
  ...searchComponents,
  ...changeComponents,
  ...usageComponents,
};

let built: ReturnType<typeof buildDocument> | undefined;

export function openApiDocument() {
  return (built ??= buildDocument(operations, components));
}
