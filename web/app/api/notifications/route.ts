// /api/notifications: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const GET = h.notifications;
export const DELETE = h.clearNotifications;
