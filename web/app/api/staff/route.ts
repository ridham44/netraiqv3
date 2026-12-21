// /api/staff: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const GET = h.staff;
export const POST = h.addStaff;
