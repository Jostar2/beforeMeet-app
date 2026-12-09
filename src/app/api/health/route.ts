// GET /api/health: 컨테이너·프록시용 경량 생존·준비 확인. 드레이닝 중이면 503.
import { NextResponse } from "next/server";
import { getRuntime, isRuntimeDraining } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  if (isRuntimeDraining()) {
    return NextResponse.json({ ok: false, status: "draining" }, { status: 503, headers: NO_STORE });
  }
  try {
    const db = getRuntime().db;
    db.prepare("SELECT 1").get();
    const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
    const schemaVersion = typeof row?.user_version === "number" ? row.user_version : 0;
    return NextResponse.json({ ok: true, status: "ok", schemaVersion }, { status: 200, headers: NO_STORE });
  } catch {
    return NextResponse.json({ ok: false, status: "error" }, { status: 503, headers: NO_STORE });
  }
}
