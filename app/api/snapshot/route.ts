import { json } from "@/lib/auth";
import { isAdmin, requireTill } from "@/lib/access";
import { snapshot } from "@/lib/pos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireTill(request);
  if (viewer instanceof Response) return viewer;
  const data = await snapshot();
  return json({
    ...data,
    viewer: {
      name: viewer.name,
      simulated: viewer.simulated,
      stage: viewer.stage,
      role: viewer.role,
      via: viewer.via,
      admin: await isAdmin(request, viewer),
    },
  });
}
