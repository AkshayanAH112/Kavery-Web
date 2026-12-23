import { z } from "zod";
import { ScheduleRule } from "@/lib/push-schedule";
import { PUSH_AUDIENCES } from "@/lib/push-topics";

/** What the console sends to create or edit a scheduled notification. */
const Content = z.object({
  topic: z.enum(PUSH_AUDIENCES),
  studentIds: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).transform((ids) => [...new Set(ids)]).optional(),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(240).optional(),
  // Same-site paths only, as when sending now. Empty means none.
  url: z.union([z.literal(""), z.string().trim().regex(/^\/(?!\/)/).max(300)]).optional(),
  // A poster uploaded to notices/ through /api/upload; checked with ownMedia().
  image: z.object({ url: z.string().max(300), publicId: z.string().max(200) }).optional(),
});

function validAudience(input: z.infer<typeof Content>, ctx: z.RefinementCtx) {
  if (input.topic === "families" && (!input.studentIds || input.image)) {
    ctx.addIssue({ code: "custom", message: "Select at least one student. Family notifications support text and a link." });
  } else if (input.topic !== "families" && input.studentIds) {
    ctx.addIssue({ code: "custom", message: "Choose selected families to send to individual students' parents." });
  }
}
export const PushInput = Content.superRefine(validAudience);
export const ScheduleInput = Content.extend({ rule: ScheduleRule }).superRefine(validAudience);

export function scheduleError(error: z.ZodError) {
  const rule = error.issues.find((i) => i.code === "custom");
  return Response.json({ error: rule?.message ?? "Add a title, a date and a time, and make the link a path on this site (for example /en/news)." }, { status: 400 });
}

export const PASSED = () => Response.json({ error: "That time has already passed, or the repeat ends before it would next go out. Choose a later time." }, { status: 400 });
export const NOT_FOUND = () => Response.json({ error: "That scheduled notification no longer exists." }, { status: 404 });
