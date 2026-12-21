// /api/manage/ai/plan: see server/api/manage.ts (camera plan from the camera's description)
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const POST = h.aiPlanDraft;
export const PUT = h.aiPlanSave;
export const DELETE = h.aiPlanRemove;
