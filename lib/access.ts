import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { sql, type Queryable } from "./db";
import { getIdentity } from "../cursor/identity.js";
import { requireViewer, type Viewer } from "./auth";
import { requireStaff, type StaffRole } from "./staff";

const COOKIE = "zajal_till";
const ADMIN_COOKIE = "zajal_admin";
const CLIENT_LIMIT = 5;
const LOCK_MS = 15 * 60 * 1000;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
// Client keys come from forwarding headers a caller can set, so this cap holds across all callers.
const GLOBAL_FAILURE_LIMIT = 60;
const MAX_CONCURRENT_CHECKS = 4;

let checksInFlight = 0;

const direct: Queryable = {
  query: async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) => ({
    rows: await sql<T>(text, params),
  }),
};

export type TillUser = Viewer & { role: StaffRole; via: "identity" | "code" };

export class AccessError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function hashCode(code: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(code, salt, 32, (error, key) => (error ? reject(error) : resolve(key.toString("hex"))));
  });
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(request: Request, cookieName = COOKIE): string {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === cookieName) return rest.join("=");
  }
  return "";
}

async function sessionValid(request: Request, kind: "till" | "admin"): Promise<boolean> {
  const token = readCookie(request, kind === "admin" ? ADMIN_COOKIE : COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const rows = await sql<{ token_hash: string }>(
    `select token_hash from till_sessions
     where token_hash = $1 and kind = $2 and expires_at > now()`,
    [hashToken(token), kind],
  );
  return Boolean(rows[0]);
}

async function createSession(tx: Queryable, kind: "till" | "admin"): Promise<string> {
  await tx.query("delete from till_sessions where expires_at <= now()");
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  await tx.query("insert into till_sessions (token_hash, kind, expires_at) values ($1, $2, $3)", [
    hashToken(token),
    kind,
    expires,
  ]);
  return token;
}

export async function adminUnlocked(request: Request): Promise<boolean> {
  return sessionValid(request, "admin");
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
  return process.env.ADMIN_PASSWORD?.trim() ?? "";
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
  const unlocked = configured && (await sessionValid(request, "till"));
  return { configured, unlocked, setupReady: ownerSecret() !== "" };
}

type AttemptRow = {
  client_key: string;
  failed_count: number;
  locked_until: string | Date | null;
};

type AttemptScope = "till" | "admin";

function tooMany(): AccessError {
  return new AccessError("محاولات كتير. استني شوية وجرّبي تاني.", 429);
}

function locked(row: AttemptRow | undefined): boolean {
  if (!row?.locked_until) return false;
  return new Date(row.locked_until).getTime() > Date.now();
}

async function guardAttempts(scope: AttemptScope, key: string): Promise<void> {
  const [client, recent] = await Promise.all([
    sql<AttemptRow>("select client_key, failed_count, locked_until from access_attempts where client_key = $1", [key]),
    sql<{ n: string }>(
      `select count(*)::text as n from access_failures
       where scope = $1 and created_at > now() - ($2::int * interval '1 millisecond')`,
      [scope, LOCK_MS],
    ),
  ]);
  if (locked(client[0]) || Number(recent[0]?.n ?? 0) >= GLOBAL_FAILURE_LIMIT) throw tooMany();
}

async function recordFailure(scope: AttemptScope, key: string): Promise<void> {
  await sql("insert into access_failures (scope) values ($1)", [scope]);
  await sql("delete from access_failures where created_at < now() - interval '1 day'");
  await sql(
    `insert into access_attempts (client_key, failed_count, updated_at)
     values ($1, 1, now())
     on conflict (client_key) do update
       set failed_count = case when access_attempts.failed_count + 1 >= $2 then 0 else access_attempts.failed_count + 1 end,
           locked_until = case when access_attempts.failed_count + 1 >= $2 then $3::timestamptz else access_attempts.locked_until end,
           updated_at = now()`,
    [key, CLIENT_LIMIT, new Date(Date.now() + LOCK_MS).toISOString()],
  );
}

async function checkAttempt(scope: AttemptScope, key: string, matches: () => Promise<boolean>): Promise<boolean> {
  await guardAttempts(scope, key);
  if (checksInFlight >= MAX_CONCURRENT_CHECKS) throw tooMany();
  checksInFlight += 1;
  let ok = false;
  try {
    ok = await matches();
  } finally {
    checksInFlight -= 1;
  }
  if (ok) await sql("delete from access_attempts where client_key = $1", [key]);
  else await recordFailure(scope, key);
  return ok;
}

export async function saveCode(codeValue: unknown, secretValue: unknown, request: Request): Promise<string> {
  if (!ownerSecret()) throw new AccessError("تسجيل الكود مستني سر صاحبة الحساب.");
  const code = cleanCode(codeValue);
  const key = createHash("sha256").update(`admin:${clientKey(request)}`).digest("hex");
  const ok = await checkAttempt("admin", key, async () => secretMatches(secretValue));
  if (!ok) throw new AccessError("السر غلط.");
  const salt = randomBytes(16).toString("hex");
  const codeHash = await hashCode(code, salt);
  const inserted = await sql<{ id: number }>(
    "insert into access_lock (id, salt, code_hash) values (1, $1, $2) on conflict (id) do nothing returning id",
    [salt, codeHash],
  );
  if (!inserted[0]) throw new AccessError("الكود متسجل قبل كده.");
  return createSession(direct, "till");
}

export async function unlockCode(codeValue: unknown, request: Request): Promise<string> {
  const code = cleanCode(codeValue);
  const rows = await sql<{ salt: string; code_hash: string }>("select salt, code_hash from access_lock where id = 1");
  const lock = rows[0];
  if (!lock) throw new AccessError("لسه محدش سجل كود الكاشير.");
  const ok = await checkAttempt("till", clientKey(request), async () =>
    safeEqual(await hashCode(code, lock.salt), lock.code_hash),
  );
  if (!ok) throw new AccessError("الكود غلط.");
  return createSession(direct, "till");
}

export async function loginAdmin(secretValue: unknown, request: Request): Promise<string> {
  if (!ownerSecret()) throw new AccessError("سر الأدمن لسه مش متسجل.");
  const key = createHash("sha256").update(`admin:${clientKey(request)}`).digest("hex");
  const ok = await checkAttempt("admin", key, async () => secretMatches(secretValue));
  if (!ok) throw new AccessError("سر الأدمن غلط.");
  return createSession(direct, "admin");
}

export async function logoutAdmin(request: Request): Promise<void> {
  const token = readCookie(request, ADMIN_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  await sql("delete from till_sessions where token_hash = $1 and kind = 'admin'", [hashToken(token)]);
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
    role: "cashier",
    via: "code",
  };
}
