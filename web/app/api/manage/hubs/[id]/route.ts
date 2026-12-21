// /api/manage/hubs/[id]: see server/api/manage.ts
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const PATCH = h.editHub;
export const DELETE = h.removeHub;
