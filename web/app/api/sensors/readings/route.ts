// /api/sensors/readings: sensors send their readings here with their own token. See server/api/sensors.ts
import * as h from "@/server/api/sensors";

export const dynamic = "force-dynamic";
export const POST = h.postReading;
