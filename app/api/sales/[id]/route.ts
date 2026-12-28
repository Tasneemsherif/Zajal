import { json } from "@/lib/auth";
import { requireTill } from "@/lib/access";
import { PosError, saleDetails } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  try {
    const { id } = await context.params;
    return json(await saleDetails(Number(id)));
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    return json({ error: "الفاتورة متقريتش." }, 500);
  }
}
