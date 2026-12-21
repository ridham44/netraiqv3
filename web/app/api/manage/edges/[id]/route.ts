// /api/manage/edges/[id]: see server/api/manage.ts
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const PATCH = h.editEdge;
export const DELETE = h.removeEdge;
