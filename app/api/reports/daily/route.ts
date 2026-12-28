import { json } from "@/lib/auth";
import { requireTill } from "@/lib/access";
import { dailySales } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  try {
    return json(await dailySales());
  } catch (error) {
    console.error(error);
    return json({ error: "تقرير المبيعات متقراش." }, 500);
  }
}
