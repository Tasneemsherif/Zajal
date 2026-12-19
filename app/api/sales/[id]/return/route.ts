import { requireViewer, refusePreviewWrite, json } from "@/lib/auth";
import { PosError, returnSale } from "@/lib/pos";
import { requireStaff } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const staff = await requireStaff(viewer);
  if (staff instanceof Response) return staff;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const { id } = await context.params;
    const body = await request.json();
    return json(await returnSale(Number(id), body.cashierLabel));
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "المرتجع متسجلش." }, 500);
  }
}
