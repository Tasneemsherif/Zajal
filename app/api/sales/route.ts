import { requireViewer, refusePreviewWrite, json } from "@/lib/auth";
import { createSale, PosError } from "@/lib/pos";
import { requireStaff } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const staff = await requireStaff(viewer);
  if (staff instanceof Response) return staff;
  const blocked = refusePreviewWrite(viewer);
  if (blocked) return blocked;
  try {
    const body = await request.json();
    const result = await createSale({
      requestId: body.requestId,
      cashierLabel: body.cashierLabel,
      paymentMethod: body.paymentMethod,
      lines: body.lines,
      viewerSub: viewer.sub,
    });
    return json(result, result.replayed ? 200 : 201);
  } catch (error) {
    if (error instanceof PosError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "البيع متسجلش. جرّبي تاني." }, 500);
  }
}
