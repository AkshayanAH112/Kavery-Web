import { z } from "zod";
import { authorize } from "@/lib/auth/guard";
import { SendAt, readSendAt } from "@/lib/keda/helper-input";
import { deleteMessage, getMessage, rescheduleMessage, sendNow } from "@/lib/keda/helpers";
import { getClass } from "@/lib/keda/server";

type Context = RouteContext<"/api/classes/[id]/helpers/messages/[messageId]">;

const Body = z.union([z.object({ action: z.literal("send") }), z.object({ sendAt: SendAt })]);

async function load(params: Context["params"]) {
  const { id, messageId } = await params;
  const session = await getClass(id);
  return session ? getMessage(session, messageId) : null;
}
const NOT_FOUND = () => Response.json({ error: "That notification no longer exists." }, { status: 404 });
const ALREADY_SENT = () => Response.json({ error: "That notification has already been sent." }, { status: 409 });

/** `{ action: "send" }` sends it now; `{ sendAt }` moves it to another time. */
export async function PATCH(request: Request, { params }: Context) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const message = await load(params);
  if (!message) return NOT_FOUND();
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  if ("action" in parsed.data) {
    const result = await sendNow(message);
    return result ? Response.json({ result }) : ALREADY_SENT();
  }
  const read = readSendAt(parsed.data.sendAt);
  if ("error" in read) return Response.json({ error: read.error }, { status: 400 });
  const updated = await rescheduleMessage(message, read.at);
  return updated ? Response.json({ message: updated }) : ALREADY_SENT();
}

/** Only a notification that has not gone out can be removed. */
export async function DELETE(_request: Request, { params }: Context) {
  const auth = await authorize("helpers.manage");
  if (!auth.ok) return auth.response;
  const message = await load(params);
  if (!message) return NOT_FOUND();
  return (await deleteMessage(message)) ? Response.json({ ok: true }) : ALREADY_SENT();
}
