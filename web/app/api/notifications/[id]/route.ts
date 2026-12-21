// /api/notifications/[id]: see server/api/reports.ts
import * as h from "@/server/api/reports";

export const dynamic = "force-dynamic";
export const DELETE = h.clearNotification;
export const POST = h.identifyNotification;
