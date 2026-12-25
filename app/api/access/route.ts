import { AccessError, accessState, saveCode, tillCookie, unlockCode } from "@/lib/access";
import { getIdentity } from "../../../cursor/identity.js";
import { json } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return json(await accessState(request));
}

export async function POST(request: Request) {
  try {
    const identity = await getIdentity(request);
    if (identity.verified && identity.kind === "person") {
      return json({ error: "الدخول هنا بالحساب، والكود مش مطلوب." }, 400);
    }
    const body = await request.json();
    const state = await accessState(request);
    const token = state.configured
      ? await unlockCode(body.code, request)
      : await saveCode(body.code, body.secret, request);
    const response = json({ ok: true });
    response.headers.set("set-cookie", tillCookie(token, request));
    return response;
  } catch (error) {
    const status = error instanceof AccessError ? error.status : 400;
    return json({ error: error instanceof Error ? error.message : "الكود متسجلش." }, status);
  }
}
