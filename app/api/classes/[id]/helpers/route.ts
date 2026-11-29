import { z } from "zod";
import { authorize } from "@/lib/auth/guard";
import { can } from "@/lib/auth/roles";
import { addHelpers, closeHelpers, helperPanel } from "@/lib/keda/helpers";
import { getClass } from "@/lib/keda/server";

const NOT_FOUND = () => Response.json({ error: "Class not found" }, { status: 404 });

/** The class's parent helpers, the roster to choose from, and the helper notifications. */
export async function GET(_request: Request, { params }: RouteContext<"/api/classes/[id]/helpers">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const session = await getClass((await params).id);
  if (!session) return NOT_FOUND();
  // The guardian's name and phone are for education staff, as everywhere else.
  return Response.json(await helperPanel(session, can(auth.session.role, "education.manage")));
}

const Add = z.object({ studentIds: z.array(z.string().min(1).max(64)).min(1).max(60) });

/** Adds families, chosen by their child on this class's roster. */
export async function POST(request: Request, { params }: RouteContext<"/api/classes/[id]/helpers">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const session = await getClass((await params).id);
  if (!session) return NOT_FOUND();
  const parsed = Add.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Choose at least one student." }, { status: 400 });
  const result = await addHelpers(session, parsed.data.studentIds, auth.session.userId);
  if (result.added === 0) return Response.json({ error: "Those students are already helpers, or are no longer active on this class's roster." }, { status: 400 });
  return Response.json(result, { status: 201 });
}

const Close = z.object({ action: z.literal("close") });

/** `{ action: "close" }`: every helper not marked yet did not come. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/classes/[id]/helpers">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const session = await getClass((await params).id);
  if (!session) return NOT_FOUND();
  if (!Close.safeParse(await request.json().catch(() => null)).success) return Response.json({ error: "Invalid request" }, { status: 400 });
  return Response.json({ markedMissed: await closeHelpers(session, auth.session.userId) });
}
