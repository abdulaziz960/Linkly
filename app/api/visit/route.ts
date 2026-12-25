import { NextRequest, NextResponse } from "next/server";
import { fromOwnPage, mayCountVisit, networkAddress } from "../../../lib/visit-guard";
import { recordVisit } from "../../../lib/visit-store";
import { countedPath, describeAgent, isBot, visitPlace, visitSource } from "../../../lib/visits";

export const runtime = "nodejs";
const MAX_BODY = 4000;

// Counts one page view of the public website (app/VisitCounter.tsx sends it). It answers the same empty reply whether
// or not the view was counted, and a failure here never reaches the visitor.
export async function POST(request: NextRequest) {
  const done = new NextResponse(null, { status: 204 });
  const agent = (request.headers.get("user-agent") ?? "").slice(0, 500);
  if (!fromOwnPage(request.headers) || isBot(agent) || request.cookies.get("linkly_consent")?.value === "rejected") return done;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return new NextResponse(null, { status: 413 });
  const address = networkAddress(request.headers);
  if (!mayCountVisit(address)) return new NextResponse(null, { status: 429 });

  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  let body: { path?: unknown; referrer?: unknown; utm?: unknown } | null = null;
  try { body = JSON.parse(text); } catch { /* handled below */ }
  const path = countedPath(body?.path);
  if (!path) return done;

  const { app, ...device } = describeAgent(agent);
  const source = visitSource({ utm: body?.utm, referrer: body?.referrer, ownHost: request.headers.get("host") ?? "", app });
  try {
    await recordVisit({ address, agent, path, source, ...visitPlace(request.headers), ...device });
  } catch (error) {
    console.error("[visits] could not count a visit", error);
  }
  return done;
}
