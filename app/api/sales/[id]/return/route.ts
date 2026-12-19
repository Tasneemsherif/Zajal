import { refusePreviewWrite, json } from "@/lib/auth";
import { requireTill } from "@/lib/access";
import { PosError, returnSale } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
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
