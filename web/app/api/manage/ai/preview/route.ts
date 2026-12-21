// /api/manage/ai/preview: see server/api/manage.ts
import * as h from "@/server/api/manage";

export const dynamic = "force-dynamic";
export const POST = h.aiPreview;
export const GET = h.aiPreviewResult;
