import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { sql, withTransaction, type Queryable } from "./db";
import { getIdentity } from "../cursor/identity.js";
import { requireViewer, type Viewer } from "./auth";
import { requireStaff, type StaffRole } from "./staff";

const COOKIE = "zajal_till";
const ADMIN_COOKIE = "zajal_admin";
const CLIENT_LIMIT = 5;
const GLOBAL_LIMIT = 40;
const LOCK_MS = 15 * 60 * 1000;

export type TillUser = Viewer & { role: StaffRole; via: "identity" | "code" };

export class AccessError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function hashCode(code: string, salt: string): string {
  return scryptSync(code, salt, 32).toString("hex");
}

function cookieToken(codeHash: string): string {
  return createHmac("sha256", codeHash).update("zajal-till").digest("hex");
}

function readCookie(request: Request, cookieName = COOKIE): string {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === cookieName) return rest.join("=");
  }
  return "";
}

function adminToken(): string {
  const secret = ownerSecret();
  if (!secret) return "";
  return createHmac("sha256", secret).update("zajal-admin").digest("hex");
}

export function adminUnlocked(request: Request): boolean {
  const token = adminToken();
  return token !== "" && safeEqual(readCookie(request, ADMIN_COOKIE), token);
}

export async function isAdmin(request: Request, viewer: TillUser): Promise<boolean> {
  if (viewer.via === "identity" && viewer.role === "owner") return true;
  return adminUnlocked(request);
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientKey(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim() ?? "";
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const address = real || forwarded || "shared";
  return createHash("sha256").update(address).digest("hex");
}

export function cleanCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim() : "";
  if (code.length < 6 || code.length > 40) {
    throw new AccessError("الكود لازم يكون من 6 لـ 40 حرف.");
  }
  return code;
}

function ownerSecret(): string {
  const fromEnv = process.env.ADMIN_PASSWORD?.trim() ?? "";
  if (fromEnv) return fromEnv;
  // Local dev never receives the published secret. Production always sets CURSOR_APP_ID.
  if ((process.env.CURSOR_APP_ID?.trim() ?? "") === "") return "local-cashier-setup";
  return "";
}

function secretMatches(value: unknown): boolean {
  const expected = ownerSecret();
  if (!expected) return false;
  const attempt = typeof value === "string" ? value : "";
  const left = createHash("sha256").update(attempt).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export async function accessState(
  request: Request,
): Promise<{ configured: boolean; unlocked: boolean; setupReady: boolean }> {
  const rows = await sql<{ code_hash: string }>("select code_hash from access_lock where id = 1");
  const configured = Boolean(rows[0]);
  const unlocked = configured && safeEqual(readCookie(request), cookieToken(rows[0].code_hash));
  return { configured, unlocked, setupReady: ownerSecret() !== "" };
}

type AttemptRow = {
  client_key: string;
  failed_count: number;
  locked_until: string | Date | null;
};

function locked(row: AttemptRow | undefined): boolean {
  if (!row?.locked_until) return false;
  return new Date(row.locked_until).getTime() > Date.now();
}

async function guardAttempts(tx: Queryable, key: string): Promise<void> {
  await tx.query("select id from access_guard where id = 1 for update");
  const rows = await tx.query<AttemptRow>(
    "select client_key, failed_count, locked_until from access_attempts where client_key = $1 or client_key = 'global'",
    [key],
  );
  const client = rows.rows.find((row) => row.client_key === key);
  const global = rows.rows.find((row) => row.client_key === "global");
  if (locked(client) || locked(global)) {
    throw new AccessError("محاولات كتير. استني شوية وجرّبي تاني.", 429);
  }
}

async function recordFailure(tx: Queryable, key: string): Promise<void> {
  const until = new Date(Date.now() + LOCK_MS).toISOString();
  for (const [attemptKey, limit] of [
    [key, CLIENT_LIMIT],
    ["global", GLOBAL_LIMIT],
  ] as const) {
    const rows = await tx.query<AttemptRow>(
      `insert into access_attempts (client_key, failed_count, updated_at)
       values ($1, 1, now())
       on conflict (client_key) do update
         set failed_count = access_attempts.failed_count + 1,
             updated_at = now()
       returning client_key, failed_count, locked_until`,
      [attemptKey],
    );
    if ((rows.rows[0]?.failed_count ?? 0) >= limit) {
      await tx.query("update access_attempts set locked_until = $2, failed_count = 0 where client_key = $1", [
        attemptKey,
        until,
      ]);
    }
  }
}

async function clearClientFailures(tx: Queryable, key: string): Promise<void> {
  await tx.query("delete from access_attempts where client_key = $1", [key]);
}

export async function saveCode(codeValue: unknown, secretValue: unknown, request: Request): Promise<string> {
  if (!ownerSecret()) throw new AccessError("تسجيل الكود مستني سر صاحبة الحساب.");
  const code = cleanCode(codeValue);
  const key = clientKey(request);
  const token = await withTransaction(async (tx) => {
    await guardAttempts(tx, key);
    if (!secretMatches(secretValue)) {
      await recordFailure(tx, key);
      return null;
    }
    const existing = await tx.query<{ id: number }>("select id from access_lock where id = 1 for update");
    if (existing.rows[0]) throw new AccessError("الكود متسجل قبل كده.");
    const salt = randomBytes(16).toString("hex");
    const codeHash = hashCode(code, salt);
    await tx.query("insert into access_lock (id, salt, code_hash) values (1, $1, $2)", [salt, codeHash]);
    await clearClientFailures(tx, key);
    return cookieToken(codeHash);
  });
  if (!token) throw new AccessError("السر غلط.");
  return token;
}

export async function unlockCode(codeValue: unknown, request: Request): Promise<string> {
  const code = cleanCode(codeValue);
  const key = clientKey(request);
  const token = await withTransaction(async (tx) => {
    await guardAttempts(tx, key);
    const rows = await tx.query<{ salt: string; code_hash: string }>(
      "select salt, code_hash from access_lock where id = 1",
    );
    if (!rows.rows[0]) throw new AccessError("لسه محدش سجل كود الكاشير.");
    const attempt = hashCode(code, rows.rows[0].salt);
    if (!safeEqual(attempt, rows.rows[0].code_hash)) {
      await recordFailure(tx, key);
      return null;
    }
    await clearClientFailures(tx, key);
    return cookieToken(rows.rows[0].code_hash);
  });
  if (!token) throw new AccessError("الكود غلط.");
  return token;
}

export async function loginAdmin(secretValue: unknown, request: Request): Promise<string> {
  if (!ownerSecret()) throw new AccessError("سر الأدمن لسه مش متسجل.");
  const key = createHash("sha256").update(`admin:${clientKey(request)}`).digest("hex");
  const token = await withTransaction(async (tx) => {
    await guardAttempts(tx, key);
    if (!secretMatches(secretValue)) {
      await recordFailure(tx, key);
      return null;
    }
    await clearClientFailures(tx, key);
    return adminToken();
  });
  if (!token) throw new AccessError("سر الأدمن غلط.");
  return token;
}

export function tillCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=604800`;
}

export function adminCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=604800`;
}

export function clearAdminCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly${secure}; SameSite=Lax; Max-Age=0`;
}

export async function requireAdmin(request: Request): Promise<TillUser | Response> {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  if (await isAdmin(request, viewer)) return viewer;
  return Response.json(
    { error: "التعديل ده لأكونت الأدمن بس." },
    { status: 403, headers: { "cache-control": "private, no-store" } },
  );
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
    emailVerified: false,
    stage: "production",
    simulated: false,
    appVisibility: "public",
    role: "owner",
    via: "code",
  };
}
