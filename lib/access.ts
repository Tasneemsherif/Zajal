import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { sql } from "./db";
import { getIdentity } from "../cursor/identity.js";
import { requireViewer, type Viewer } from "./auth";
import { requireStaff, type StaffRole } from "./staff";

const COOKIE = "zajal_till";

export type TillUser = Viewer & { role: StaffRole; via: "identity" | "code" };

function hashCode(code: string, salt: string): string {
  return scryptSync(code, salt, 32).toString("hex");
}

function cookieToken(codeHash: string): string {
  return createHmac("sha256", codeHash).update("zajal-till").digest("hex");
}

function readCookie(request: Request): string {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return rest.join("=");
  }
  return "";
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function cleanCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim() : "";
  if (code.length < 6 || code.length > 40) {
    throw new Error("الكود لازم يكون من 6 لـ 40 حرف.");
  }
  return code;
}

export async function accessState(request: Request): Promise<{ configured: boolean; unlocked: boolean }> {
  const rows = await sql<{ code_hash: string }>("select code_hash from access_lock where id = 1");
  const configured = Boolean(rows[0]);
  const unlocked = configured && safeEqual(readCookie(request), cookieToken(rows[0].code_hash));
  return { configured, unlocked };
}

export async function saveCode(codeValue: unknown): Promise<string> {
  const code = cleanCode(codeValue);
  const existing = await sql<{ id: number }>("select id from access_lock where id = 1");
  if (existing[0]) throw new Error("الكود متسجل قبل كده.");
  const salt = randomBytes(16).toString("hex");
  const codeHash = hashCode(code, salt);
  try {
    await sql("insert into access_lock (id, salt, code_hash) values (1, $1, $2)", [salt, codeHash]);
  } catch {
    throw new Error("الكود متسجل قبل كده.");
  }
  return cookieToken(codeHash);
}

export async function unlockCode(codeValue: unknown): Promise<string> {
  const code = cleanCode(codeValue);
  const rows = await sql<{ salt: string; code_hash: string }>("select salt, code_hash from access_lock where id = 1");
  if (!rows[0]) throw new Error("لسه محدش سجل كود الكاشير.");
  const attempt = hashCode(code, rows[0].salt);
  if (!safeEqual(attempt, rows[0].code_hash)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    throw new Error("الكود غلط.");
  }
  return cookieToken(rows[0].code_hash);
}

export function tillCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=604800`;
}

export async function requireTill(request: Request): Promise<TillUser | Response> {
  const identity = await getIdentity(request);
  if (identity.verified && identity.kind === "person") {
    const viewer = await requireViewer(request);
    if (viewer instanceof Response) return viewer;
    const staff = await requireStaff(viewer);
    if (staff instanceof Response) return staff;
    return { ...viewer, role: staff.role, via: "identity" };
  }

  const state = await accessState(request);
  if (!state.configured) {
    return Response.json(
      { error: "اكتبي كود الكاشير الأول.", setup: true },
      { status: 401, headers: { "cache-control": "private, no-store" } },
    );
  }
  if (!state.unlocked) {
    return Response.json(
      { error: "اكتبي كود الكاشير.", setup: false },
      { status: 401, headers: { "cache-control": "private, no-store" } },
    );
  }
  return {
    sub: "code",
    name: "كاشير",
    email: "",
    stage: "production",
    simulated: false,
    appVisibility: "public",
    role: "owner",
    via: "code",
  };
}
