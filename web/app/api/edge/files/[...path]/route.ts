// /api/edge/files/[...path]: see server/api/edge.ts
import * as h from "@/server/api/edge";

export const dynamic = "force-dynamic";
export const GET = h.getFileRoute;
export const PUT = h.putFileRoute;
