// /api/ai-ask: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const GET = h.questions;
export const POST = h.ask;
