// /api/admin/companies/[id]/users: see server/api/admin.ts
import * as h from "@/server/api/admin";

export const dynamic = "force-dynamic";
export const GET = h.users;
export const POST = h.addUser;
