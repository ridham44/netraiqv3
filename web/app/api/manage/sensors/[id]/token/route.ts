// /api/manage/sensors/[id]/token: see server/api/sensors.ts
import * as h from "@/server/api/sensors";

export const dynamic = "force-dynamic";
export const POST = h.newSensorToken;
