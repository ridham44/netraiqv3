// /api/admin/companies/[id]: see server/api/admin.ts
import * as h from "@/server/api/admin";

export const dynamic = "force-dynamic";
export const PATCH = h.updateCompany;
export const DELETE = h.removeCompany;
