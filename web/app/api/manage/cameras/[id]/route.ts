// /api/manage/cameras/[id]: see server/api/manage.ts
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const PATCH = h.editCamera;
export const DELETE = h.removeCamera;
