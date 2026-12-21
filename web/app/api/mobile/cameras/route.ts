// /api/mobile/cameras: see server/api/mobile.ts
import * as h from "@/server/api/mobile";

export const dynamic = "force-dynamic";
export const GET = h.listCameras;
export const POST = h.powerCameras;
