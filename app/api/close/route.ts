import { requireViewer, refusePreviewWrite, json } from "@/lib/auth";
import { PosError, saveCloseCount } from "@/lib/pos";
import { requireOwner, requireStaff } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const staff = await requireStaff(viewer);
  if (staff instanceof Response) return staff;
  const owner = requireOwner(staff.role);
  if (owner) return owner;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    return json(await saveCloseCount(body));
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "الإقفال متسجلش." }, 500);
  }
}
