import { requireIdentity } from "../cursor/identity.js";

export type Viewer = {
  sub: string;
  name: string;
  email: string;
  emailVerified: boolean;
  stage: "production" | "preview";
  simulated: boolean;
  appVisibility: "private" | "team" | "public";
};

export async function requireViewer(request: Request): Promise<Viewer | Response> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  if (!identity.verified) {
    return Response.json({ error: "محتاجة تسجيل دخول." }, { status: 401, headers: noStore });
  }
  if (identity.kind !== "person") {
    return Response.json({ error: "الدخول متاح للأشخاص فقط." }, { status: 403, headers: noStore });
  }
  return {
    sub: identity.sub,
    name: identity.name || identity.email || "كاشير",
    email: identity.email,
    emailVerified: identity.emailVerified === true,
    stage: identity.stage === "preview" ? "preview" : "production",
    simulated: identity.simulated === true,
    appVisibility: identity.appVisibility,
  };
}

export function refusePreviewWrite(viewer: Viewer): Response | null {
  if (viewer.stage !== "preview") return null;
  return Response.json(
    { error: "نسخة المعاينة للقراءة فقط، علشان مبيعات الإيفينت متتلخبطش." },
    { status: 403, headers: noStore },
  );
}

export const noStore = { "cache-control": "private, no-store" };

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: noStore });
}
