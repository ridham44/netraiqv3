// /api/admin/companies: see server/api/admin.ts
import * as h from "@/server/api/admin";

export const dynamic = "force-dynamic";
export const GET = h.companies;
export const POST = h.createCompany;
