// /api/manage/ai: see server/api/manage.ts
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const GET = h.aiSettings;
export const PUT = h.saveAiSettings;
