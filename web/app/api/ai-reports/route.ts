// /api/ai-reports: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const GET = h.reports;
export const POST = h.requestReport;
