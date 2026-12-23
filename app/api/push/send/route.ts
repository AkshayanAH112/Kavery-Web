import { PushInput } from "@/lib/push-schedule-input";
import { validateRecipients } from "@/lib/push-families";
import { authorize } from "@/lib/auth/guard";
import { ownMedia } from "@/lib/content/server";
import { isPushConfigured, sendAndLog } from "@/lib/push";
import { getPushConsole } from "@/lib/push-schedules";


export async function GET() {
  const auth = await authorize("push.send");
  if (!auth.ok) return auth.response;
  return Response.json(await getPushConsole());
}

export async function POST(request: Request) {
  const auth = await authorize("push.send");
  if (!auth.ok) return auth.response;

  const parsed = PushInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  if (!isPushConfigured()) return Response.json({ error: "Push keys are not set on this deployment yet." }, { status: 503 });

  const { topic, studentIds, title, body, url, image: imageInput } = parsed.data;
  const invalid = await validateRecipients(studentIds);
  if (invalid) return invalid;
  const image = imageInput ? ownMedia(imageInput.url, imageInput.publicId, "notices") : null;
  if (imageInput && !image) return Response.json({ error: "That poster was not uploaded here. Choose it again." }, { status: 400 });

  const result = await sendAndLog({ topic, studentIds, title, body, url, poster: image, sentBy: auth.session.userId });
  return Response.json({ ...result, logId: undefined });
}
