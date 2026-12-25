import { refusePreviewWrite, json } from "@/lib/auth";
import { isAdmin, requireTill } from "@/lib/access";
import { countSizes, PosError } from "@/lib/pos";
import { requireOwner } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  const owner = requireOwner(viewer.role);
  if (owner) return owner;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    return json(await countSizes({ ...body, allowPriceChange: await isAdmin(request, viewer) }));
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "جرد المقاسات متسجلش." }, 500);
  }
}
