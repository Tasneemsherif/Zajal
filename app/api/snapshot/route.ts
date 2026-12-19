import { requireViewer, json } from "@/lib/auth";
import { snapshot } from "@/lib/pos";
import { requireStaff } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const staff = await requireStaff(viewer);
  if (staff instanceof Response) return staff;
  const data = await snapshot();
  return json({
    ...data,
    viewer: { name: viewer.name, simulated: viewer.simulated, stage: viewer.stage, role: staff.role },
  });
}
