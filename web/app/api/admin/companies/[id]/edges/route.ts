// /api/admin/companies/[id]/edges: see server/api/admin.ts
import * as h from "@/server/api/admin";

export const dynamic = "force-dynamic";
export const GET = h.edges;
export const POST = h.addEdge;
