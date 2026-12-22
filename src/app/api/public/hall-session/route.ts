import { NextResponse } from "next/server";
import { hallEventByKind } from "@/lib/hall/events";
import { getHallSessionPublic } from "@/lib/hall/ensure-slots";
import { jsonPublicApiError } from "@/lib/public-api-error";
import { jsonPublicReadResponse, publicReadCorsHeaders } from "@/lib/public-orders-cors";

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: publicReadCorsHeaders(req) });
}

/** Сеанс концерта в зале Дома Рождества. GET ?kind=… */
export async function GET(req: Request) {
  try {
    const event = hallEventByKind(new URL(req.url).searchParams.get("kind"));
    if (!event) {
      return jsonPublicReadResponse(req, { error: "SLOT_NOT_FOUND", hint: "Сеанс не найден" }, 404);
    }
    return jsonPublicReadResponse(req, await getHallSessionPublic(event), 200);
  } catch (err) {
    return jsonPublicApiError(req, err);
  }
}
