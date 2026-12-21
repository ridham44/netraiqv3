// /api/admin/users/[id]: see server/api/admin.ts
import * as h from "@/server/api/admin";

export const dynamic = "force-dynamic";
export const PATCH = h.updateUser;
export const DELETE = h.removeUser;
