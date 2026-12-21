// /api/edge/files: see server/api/edge.ts
import * as h from "@/server/api/edge";

export const dynamic = "force-dynamic";
export const GET = h.listFilesRoute;
export const DELETE = h.removeFilesRoute;
