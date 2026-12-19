import { sql, withTransaction } from "./db";
import type { Viewer } from "./auth";

export type StaffRole = "owner" | "cashier";

export type StaffMember = {
  id: number;
  email: string | null;
  role: StaffRole;
};

type StaffRow = {
  id: number;
  email: string | null;
  viewer_sub: string | null;
  role: StaffRole;
};

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function canBootstrap(viewer: Viewer): boolean {
  return viewer.simulated || viewer.appVisibility === "private" || viewer.appVisibility === "team";
}

export async function requireStaff(viewer: Viewer): Promise<{ role: StaffRole } | Response> {
  const email = viewer.emailVerified ? normalizeEmail(viewer.email) : "";
  const member = await withTransaction(async (tx) => {
    const existing = await tx.query<StaffRow>(
      `select id, email, viewer_sub, role from staff
       where viewer_sub = $1 or ($2 <> '' and email = $2)
       limit 1
       for update`,
      [viewer.sub, email],
    );
    if (existing.rows[0]) {
      if (!existing.rows[0].viewer_sub) {
        await tx.query("update staff set viewer_sub = $2 where id = $1 and viewer_sub is null", [
          existing.rows[0].id,
          viewer.sub,
        ]);
      }
      return existing.rows[0];
    }

    const count = await tx.query<{ n: string }>("select count(*)::text as n from staff");
    if (Number(count.rows[0]?.n ?? 0) === 0 && canBootstrap(viewer)) {
      try {
        const inserted = await tx.query<StaffRow>(
          `insert into staff (email, viewer_sub, role)
           values ($1, $2, 'owner')
           returning id, email, viewer_sub, role`,
          [viewer.emailVerified ? email || null : null, viewer.sub],
        );
        return inserted.rows[0];
      } catch {
        const again = await tx.query<StaffRow>(
          `select id, email, viewer_sub, role from staff
           where viewer_sub = $1 or ($2 <> '' and email = $2)
           limit 1`,
          [viewer.sub, email],
        );
        return again.rows[0] ?? null;
      }
    }
    return null;
  });

  if (!member) {
    return Response.json(
      { error: "الحساب ده مش متسجل ضمن فريق الكاشير." },
      { status: 403, headers: { "cache-control": "private, no-store" } },
    );
  }
  return { role: member.role };
}

export function requireOwner(role: StaffRole): Response | null {
  if (role === "owner") return null;
  return Response.json(
    { error: "التعديل ده لصاحب الحساب بس." },
    { status: 403, headers: { "cache-control": "private, no-store" } },
  );
}

export async function listStaff(): Promise<StaffMember[]> {
  const rows = await sql<StaffRow>("select id, email, viewer_sub, role from staff order by role, id");
  return rows.map((row) => ({ id: row.id, email: row.email, role: row.role }));
}

export async function addCashier(emailValue: unknown): Promise<StaffMember> {
  const email = typeof emailValue === "string" ? normalizeEmail(emailValue) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
    throw new Error("اكتبي إيميل الكاشير بشكل صحيح.");
  }
  const rows = await sql<StaffRow>(
    `insert into staff (email, role) values ($1, 'cashier')
     returning id, email, viewer_sub, role`,
    [email],
  );
  return { id: rows[0].id, email: rows[0].email, role: rows[0].role };
}

export async function removeCashier(idValue: unknown): Promise<void> {
  const id = Number(idValue);
  if (!Number.isInteger(id) || id <= 0) throw new Error("الكاشير مش موجود.");
  const rows = await sql<StaffRow>("delete from staff where id = $1 and role = 'cashier' returning id, email, viewer_sub, role", [id]);
  if (!rows[0]) throw new Error("مينفعش تمسحي صاحب الحساب.");
}
