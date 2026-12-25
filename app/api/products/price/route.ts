import { requireAdmin } from "@/lib/access";
import { json, refusePreviewWrite } from "@/lib/auth";
import { PosError, updatePrice } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireAdmin(request);
  if (viewer instanceof Response) return viewer;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    return json(await updatePrice(body));
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "السعر متغيرش." }, 500);
  }
}
