import { AccessError, adminCookie, adminUnlocked, clearAdminCookie, loginAdmin, logoutAdmin, requireTill } from "@/lib/access";
import { json } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  const identityAdmin = viewer.via === "identity" && viewer.role === "owner";
  return json({ admin: identityAdmin || (await adminUnlocked(request)) });
}

export async function POST(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  try {
    const body = await request.json();
    const token = await loginAdmin(body.secret, request);
    const response = json({ admin: true });
    response.headers.set("set-cookie", adminCookie(token, request));
    return response;
  } catch (error) {
    const status = error instanceof AccessError ? error.status : 400;
    return json({ error: error instanceof Error ? error.message : "دخول الأدمن متسجلش." }, status);
  }
}

export async function DELETE(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  await logoutAdmin(request);
  const response = json({ admin: false });
  response.headers.set("set-cookie", clearAdminCookie(request));
  return response;
}
