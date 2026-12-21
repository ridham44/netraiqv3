// /api/staff/faces: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const GET = h.staffFaces;
export const POST = h.useStaffFace;
