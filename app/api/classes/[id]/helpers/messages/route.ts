import { z } from "zod";
import { authorize } from "@/lib/auth/guard";
import { SendAt, readSendAt } from "@/lib/keda/helper-input";
import { HELPER_KINDS } from "@/lib/keda/helper-text";
import { createMessage } from "@/lib/keda/helpers";
import { getClass } from "@/lib/keda/server";

/** `sendAt` null sends it now; otherwise the Cron Trigger sends it at that Sri Lanka time. */
const Body = z.object({ kind: z.enum(HELPER_KINDS), sendAt: SendAt.nullable() });

export async function POST(request: Request, { params }: RouteContext<"/api/classes/[id]/helpers/messages">) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const session = await getClass((await params).id);
  if (!session) return Response.json({ error: "Class not found" }, { status: 404 });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  let sendAt: Date | null = null;
  if (parsed.data.sendAt !== null) {
    const read = readSendAt(parsed.data.sendAt);
    if ("error" in read) return Response.json({ error: read.error }, { status: 400 });
    sendAt = read.at;
  }
  return Response.json(await createMessage(session, parsed.data.kind, sendAt, auth.session.userId), { status: 201 });
}
