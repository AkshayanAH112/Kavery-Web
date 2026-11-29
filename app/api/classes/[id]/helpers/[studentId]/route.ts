import { z } from "zod";
import { authorize } from "@/lib/auth/guard";
import { markHelper, removeHelper } from "@/lib/keda/helpers";
import { getClass } from "@/lib/keda/server";

const NOT_FOUND = (what = "Class") => Response.json({ error: `${what} not found` }, { status: 404 });

/** `present`: true came, false did not come, null back to not marked. */
const Mark = z.object({ present: z.boolean().nullable() });

export async function PATCH(request: Request, { params }: RouteContext<"/api/classes/[id]/helpers/[studentId]">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const { id, studentId } = await params;
  const session = await getClass(id);
  if (!session) return NOT_FOUND();
  const parsed = Mark.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  if (!(await markHelper(session, studentId, parsed.data.present, auth.session.userId))) return NOT_FOUND("Helper");
  return Response.json({ ok: true });
}

/** Takes a family off this class's helpers. A notification already on their phone cannot be recalled. */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/classes/[id]/helpers/[studentId]">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const { id, studentId } = await params;
  const session = await getClass(id);
  if (!session) return NOT_FOUND();
  const removed = await removeHelper(session, studentId);
  if (!removed) return NOT_FOUND("Helper");
  return Response.json({ ok: true, wasInvited: !!removed.invitedAt });
}
