import { refusePreviewWrite, json } from "@/lib/auth";
import { requireTill } from "@/lib/access";
import { addCashier, listStaff, removeCashier, requireOwner } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function owner(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  const denied = requireOwner(viewer.via === "identity" ? viewer.role : "cashier");
  if (denied) return denied;
  return viewer;
}

export async function GET(request: Request) {
  const viewer = await owner(request);
  if (viewer instanceof Response) return viewer;
  return json({ staff: await listStaff() });
}

export async function POST(request: Request) {
  const viewer = await owner(request);
  if (viewer instanceof Response) return viewer;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    return json(await addCashier(body.email), 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "الكاشير متضافش.";
    const duplicate = message.includes("unique") || message.includes("duplicate");
    return json({ error: duplicate ? "الإيميل ده متسجل قبل كده." : message }, duplicate ? 409 : 400);
  }
}

export async function DELETE(request: Request) {
  const viewer = await owner(request);
  if (viewer instanceof Response) return viewer;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    await removeCashier(body.id);
    return json({ ok: true });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "الكاشير متمسحش." }, 400);
  }
}
