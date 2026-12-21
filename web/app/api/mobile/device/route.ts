// /api/mobile/device: see server/api/mobile.ts
import * as h from "@/server/api/mobile";

export const dynamic = "force-dynamic";
export const PUT = h.saveDevice;
export const DELETE = h.removeDevice;
