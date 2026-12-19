import { requireViewer, json } from "@/lib/auth";
import { snapshot } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireViewer(request);
  if (viewer instanceof Response) return viewer;
  const data = await snapshot();
  return json({ ...data, viewer: { name: viewer.name, simulated: viewer.simulated, stage: viewer.stage } });
}
