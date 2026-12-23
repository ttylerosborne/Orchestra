import { fileRoutes } from "@/lib/file-routes";

const routes = fileRoutes("task");

export const GET = routes.list;
export const POST = routes.attach;
