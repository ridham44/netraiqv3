// /api/manage/sensors/[id]: see server/api/sensors.ts
import * as h from "@/server/api/sensors";

export const dynamic = "force-dynamic";
export const PATCH = h.editSensor;
export const DELETE = h.removeSensor;
