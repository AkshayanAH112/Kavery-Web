/**
 * Parent helpers for a class: the families staff choose by hand to help with
 * supervision and arrangements, the notifications staff schedule for them, and
 * whether each parent came.
 *
 * This is the parent's record and is kept apart from the child's: nothing here
 * goes through recordAttendance() or touches leaves, alerts or locks.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getDayRange } from "@/lib/dates";
import { sendPushToFamilies } from "@/lib/push";
import { LATE_LIMIT_MS } from "@/lib/push-schedule";
import { MAX_SIBLINGS } from "@/lib/keda/meetings";
import { HELPER_TITLE, helperText, missedText, type Duty, type HelperKind } from "@/lib/keda/helper-text";
import { getClass, getRoster, type ClassRow, type StudentRow } from "@/lib/keda/server";
import { normalizePhone } from "@/lib/membership/rules";

const { classHelpers: H, helperMessages: HM, classSessions: C, students: S, pushSubscriptions: P } = schema;
export type HelperRow = typeof H.$inferSelect;
export type HelperMessageRow = typeof HM.$inferSelect;

/** D1 takes at most 100 bound values per statement. */
const ID_CHUNK = 40;
function chunks<T>(list: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const PARENT_LINK = "/{locale}/parents";
const duty = (student: StudentRow, session: ClassRow): Duty => ({ name: student.name, grade: session.grade, date: session.date.toISOString(), time: session.time ?? null });

/** Runs after the response when the platform allows it; a failed push never fails the request. */
async function inBackground(work: Promise<unknown>) {
  const push = work.catch((error) => console.error("helper push failed", error));
  const ctx = getCloudflareContext().ctx;
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(push);
  else await push;
}

/**
 * Which children make up each family: the child and their brothers and sisters on
 * the same guardian phone. A phone on more children than a family has is shared or
 * a placeholder, so that child stands alone — as for parent meetings.
 */
async function familyOf() {
  const rows = await getDb().select({ id: S.id, guardianPhone: S.guardianPhone }).from(S).where(eq(S.isActive, true));
  const byPhone = new Map<string, string[]>();
  for (const r of rows) {
    const phone = normalizePhone(r.guardianPhone ?? "");
    if (phone.length < 7) continue;
    byPhone.set(phone, [...(byPhone.get(phone) ?? []), r.id]);
  }
  return (student: Pick<StudentRow, "id" | "guardianPhone">) => {
    const group = byPhone.get(normalizePhone(student.guardianPhone ?? "")) ?? [];
    if (group.length > MAX_SIBLINGS + 1) return [student.id];
    return [...new Set([student.id, ...group])];
  };
}

/** The children whose parent has notifications on, on at least one phone. */
async function linkedChildren() {
  const rows = await getDb().select({ studentIds: P.studentIds }).from(P).where(sql`${P.studentIds} != '[]'`);
  return new Set(rows.flatMap((r) => r.studentIds));
}

/** Each child's helper record over the other classes: invited, came, did not come, and the last class they were asked to. */
async function historyOf(studentIds: string[], exceptClassId: string) {
  const db = getDb();
  const rows = (
    await Promise.all(
      chunks(studentIds, ID_CHUNK).map((ids) =>
        db.select({ studentId: H.studentId, present: H.present, date: C.date }).from(H).innerJoin(C, eq(C.id, H.classId)).where(and(inArray(H.studentId, ids), ne(H.classId, exceptClassId))),
      ),
    )
  ).flat();
  const out = new Map<string, { invited: number; came: number; missed: number; last: string | null }>();
  for (const r of rows) {
    const h = out.get(r.studentId) ?? { invited: 0, came: 0, missed: 0, last: null };
    h.invited++;
    if (r.present === true) h.came++;
    if (r.present === false) h.missed++;
    if (!h.last || r.date.toISOString() > h.last) h.last = r.date.toISOString();
    out.set(r.studentId, h);
  }
  return (id: string) => out.get(id) ?? { invited: 0, came: 0, missed: 0, last: null };
}

const messageDoc = (m: HelperMessageRow) => ({
  id: m.id,
  kind: m.kind as HelperKind,
  sendAt: m.sendAt.getTime(),
  status: m.status as "pending" | "sent" | "missed",
  sentAt: m.sentAt?.getTime() ?? null,
  families: m.families,
  reached: m.reached,
});
export type HelperMessageDoc = ReturnType<typeof messageDoc>;

/**
 * Everything the class page's Helpers panel shows: the helpers, the rest of the
 * roster to choose from, and the notifications. `full` adds the guardian's name
 * and phone, which only education staff see.
 */
export async function helperPanel(session: ClassRow, full: boolean) {
  const db = getDb();
  const [rows, roster, messages, linked, family] = await Promise.all([
    db.select({ helper: H, student: S }).from(H).innerJoin(S, eq(S.id, H.studentId)).where(eq(H.classId, session.id)).orderBy(asc(H.createdAt)),
    getRoster(session, { activeOnly: true }),
    db.select().from(HM).where(eq(HM.classId, session.id)).orderBy(asc(HM.sendAt)),
    linkedChildren(),
    familyOf(),
  ]);
  const chosen = new Set(rows.map((r) => r.student.id));
  const candidates = roster.filter((s) => !chosen.has(s.id));
  const history = await historyOf([...rows.map((r) => r.student.id), ...candidates.map((s) => s.id)], session.id);
  const reachable = (s: StudentRow) => family(s).some((id) => linked.has(id));
  const contact = (s: StudentRow) => (full ? { guardianName: s.guardianName || null, guardianPhone: s.guardianPhone || null, whatsapp: s.whatsapp || null } : {});

  return {
    helpers: rows.map(({ helper, student }) => ({
      studentId: student.id,
      name: student.name,
      registrationNumber: student.registrationNumber,
      status: helper.present === null ? ("unmarked" as const) : helper.present ? ("came" as const) : ("missed" as const),
      invitedAt: helper.invitedAt?.getTime() ?? null,
      remindedAt: helper.remindedAt?.getTime() ?? null,
      reachable: reachable(student),
      history: history(student.id),
      text: helperText("invite", duty(student, session)),
      ...contact(student),
    })),
    candidates: candidates.map((s) => ({ studentId: s.id, name: s.name, registrationNumber: s.registrationNumber, reachable: reachable(s), history: history(s.id) })),
    messages: messages.map(messageDoc),
  };
}
export type HelperPanel = Awaited<ReturnType<typeof helperPanel>>;

/**
 * Adds families to a class's helpers: active children on its roster only. When
 * the invitation has already gone out, the new families are sent theirs now.
 */
export async function addHelpers(session: ClassRow, studentIds: string[], userId: string) {
  const db = getDb();
  const roster = new Map((await getRoster(session, { activeOnly: true })).map((s) => [s.id, s]));
  const wanted = [...new Set(studentIds)].filter((id) => roster.has(id));
  if (wanted.length === 0) return { added: 0, invitedNow: false };
  const added: string[] = [];
  for (const part of chunks(wanted, 10)) {
    const rows = await db
      .insert(H)
      .values(part.map((studentId) => ({ classId: session.id, studentId, addedBy: userId })))
      .onConflictDoNothing()
      .returning({ studentId: H.studentId });
    added.push(...rows.map((r) => r.studentId));
  }
  const [sentInvite] = await db
    .select({ id: HM.id })
    .from(HM)
    .where(and(eq(HM.classId, session.id), eq(HM.kind, "invite"), eq(HM.status, "sent")))
    .limit(1);
  if (sentInvite && added.length) await inBackground(notify(session, "invite", added));
  return { added: added.length, invitedNow: !!sentInvite && added.length > 0 };
}

export async function removeHelper(session: ClassRow, studentId: string) {
  const removed = await getDb()
    .delete(H)
    .where(and(eq(H.classId, session.id), eq(H.studentId, studentId)))
    .returning({ invitedAt: H.invitedAt });
  return removed[0] ?? null;
}

/** Came, did not come, or back to not marked. A "did not come" may complete a run of missed duties. */
export async function markHelper(session: ClassRow, studentId: string, present: boolean | null, userId: string) {
  const updated = await getDb()
    .update(H)
    .set({ present, markedBy: present === null ? null : userId, markedAt: present === null ? null : new Date() })
    .where(and(eq(H.classId, session.id), eq(H.studentId, studentId)))
    .returning({ id: H.id });
  if (!updated.length) return false;
  if (present === false) await inBackground(checkMissed([studentId]));
  return true;
}

/** After the class: every helper not marked did not come. */
export async function closeHelpers(session: ClassRow, userId: string) {
  const rows = await getDb()
    .update(H)
    .set({ present: false, markedBy: userId, markedAt: new Date() })
    .where(and(eq(H.classId, session.id), isNull(H.present)))
    .returning({ studentId: H.studentId });
  if (rows.length) await inBackground(checkMissed(rows.map((r) => r.studentId)));
  return rows.length;
}

/**
 * For each family, its marked duties newest first: when the newest two or more
 * were all missed and the newest has not had its notice yet, the family is sent
 * one, in Tamil and English. Raised once per run, on the duty that made it.
 */
async function checkMissed(studentIds: string[]) {
  const db = getDb();
  const family = await familyOf();
  for (const studentId of studentIds) {
    const rows = await db
      .select({ helper: H, date: C.date, student: S })
      .from(H)
      .innerJoin(C, eq(C.id, H.classId))
      .innerJoin(S, eq(S.id, H.studentId))
      .where(and(eq(H.studentId, studentId), isNotNull(H.present)))
      .orderBy(desc(C.date), desc(H.createdAt))
      .limit(12);
    let run = 0;
    while (run < rows.length && rows[run].helper.present === false) run++;
    const latest = rows[0];
    if (run < 2 || !latest || latest.helper.missedNoticeAt) continue;
    const text = missedText({ name: latest.student.name, missed: run });
    await sendPushToFamilies(family(latest.student), { title: HELPER_TITLE, body: `${text.ta}\n${text.en}`, url: PARENT_LINK, tag: `helper-missed-${studentId}` });
    await db.update(H).set({ missedNoticeAt: new Date() }).where(eq(H.id, latest.helper.id));
  }
}

/**
 * Sends one kind of notification to helper families of a class, each worded with
 * their own child's name. An invitation goes to families not yet invited (or only
 * `only`); a reminder to every family not yet marked. Returns how many families it
 * was for and how many it reached on at least one phone.
 */
async function notify(session: ClassRow, kind: HelperKind, only?: string[]) {
  const db = getDb();
  const rows = await db
    .select({ helper: H, student: S })
    .from(H)
    .innerJoin(S, eq(S.id, H.studentId))
    .where(and(eq(H.classId, session.id), only ? inArray(H.studentId, only.slice(0, 50)) : kind === "invite" ? isNull(H.invitedAt) : isNull(H.present)));
  const family = await familyOf();
  let reached = 0;
  for (const { helper, student } of rows) {
    const text = helperText(kind, duty(student, session));
    const result = await sendPushToFamilies(family(student), { title: HELPER_TITLE, body: `${text.ta}\n${text.en}`, url: PARENT_LINK, tag: `helper-${session.id}-${student.id}` });
    if (result.delivered > 0) {
      reached++;
      await db.update(H).set(kind === "invite" ? { invitedAt: new Date() } : { remindedAt: new Date() }).where(eq(H.id, helper.id));
    }
  }
  return { families: rows.length, reached };
}

/** Sends a claimed message and records what it reached. */
async function deliver(message: HelperMessageRow) {
  const session = await getClass(message.classId);
  const result = session ? await notify(session, message.kind as HelperKind) : { families: 0, reached: 0 };
  await getDb().update(HM).set(result).where(eq(HM.id, message.id));
  return result;
}

export async function getMessage(session: ClassRow, id: unknown) {
  if (typeof id !== "string") return null;
  const [row] = await getDb()
    .select()
    .from(HM)
    .where(and(eq(HM.id, id), eq(HM.classId, session.id)))
    .limit(1);
  return row ?? null;
}

/** A notification for later, or (`sendAt` null) one sent now. */
export async function createMessage(session: ClassRow, kind: HelperKind, sendAt: Date | null, userId: string) {
  const [row] = await getDb()
    .insert(HM)
    .values({ classId: session.id, kind, sendAt: sendAt ?? new Date(), createdBy: userId })
    .returning();
  if (sendAt) return { message: messageDoc(row), result: null };
  const result = await sendNow(row);
  return { message: result ? messageDoc({ ...row, status: "sent", sentAt: new Date(), ...result }) : messageDoc(row), result };
}

/**
 * Sends a pending or missed message now. Claimed in the same statement that checks
 * its status, so a cron run at the same moment cannot send it twice.
 */
export async function sendNow(message: HelperMessageRow) {
  const claimed = await getDb()
    .update(HM)
    .set({ status: "sent", sentAt: new Date() })
    .where(and(eq(HM.id, message.id), inArray(HM.status, ["pending", "missed"])))
    .returning();
  if (!claimed.length) return null;
  return deliver(claimed[0]);
}

export async function rescheduleMessage(message: HelperMessageRow, sendAt: Date) {
  const [row] = await getDb()
    .update(HM)
    .set({ sendAt, status: "pending" })
    .where(and(eq(HM.id, message.id), ne(HM.status, "sent")))
    .returning();
  return row ? messageDoc(row) : null;
}

/** Only a message that has not gone out can be removed; a sent one is the record of what families were told. */
export async function deleteMessage(message: HelperMessageRow) {
  const removed = await getDb()
    .delete(HM)
    .where(and(eq(HM.id, message.id), ne(HM.status, "sent")))
    .returning({ id: HM.id });
  return removed.length > 0;
}

/** Called once a minute by the Cron Trigger: sends every pending helper message whose time has come. */
export async function runDueHelperMessages(now = Date.now()) {
  const db = getDb();
  const due = await db
    .select()
    .from(HM)
    .where(and(eq(HM.status, "pending"), lte(HM.sendAt, new Date(now))))
    .orderBy(asc(HM.sendAt))
    .limit(10);
  const report: { id: string; outcome: "sent" | "missed" | "skipped"; reached?: number }[] = [];
  for (const row of due) {
    const late = now - row.sendAt.getTime() > LATE_LIMIT_MS;
    const claimed = await db
      .update(HM)
      .set(late ? { status: "missed" } : { status: "sent", sentAt: new Date(now) })
      .where(and(eq(HM.id, row.id), eq(HM.status, "pending")))
      .returning();
    if (!claimed.length) {
      report.push({ id: row.id, outcome: "skipped" });
      continue;
    }
    if (late) {
      report.push({ id: row.id, outcome: "missed" });
      continue;
    }
    try {
      const result = await deliver(claimed[0]);
      report.push({ id: row.id, outcome: "sent", reached: result.reached });
    } catch (error) {
      // Not retried: some families may already have it. Staff see it as missed and can send it again.
      console.error("helper message failed", row.id, error);
      await db.update(HM).set({ status: "missed" }).where(eq(HM.id, row.id));
      report.push({ id: row.id, outcome: "missed" });
    }
  }
  return report;
}

/**
 * For the parent page: the classes from today on that this family has been asked
 * to help at, once they have been told (an invitation or reminder reached them, or
 * the class's invitation has gone out) — never before the time staff chose.
 */
export async function helperDutiesForParent(student: StudentRow) {
  const db = getDb();
  const rows = await db
    .select({ helper: H, session: C })
    .from(H)
    .innerJoin(C, eq(C.id, H.classId))
    .where(and(eq(H.studentId, student.id), isNull(H.present), gte(C.date, getDayRange().start)))
    .orderBy(asc(C.date))
    .limit(5);
  if (rows.length === 0) return [];
  const sent = await db
    .select({ classId: HM.classId })
    .from(HM)
    .where(and(inArray(HM.classId, rows.map((r) => r.session.id)), eq(HM.status, "sent")));
  const told = new Set(sent.map((s) => s.classId));
  return rows
    .filter(({ helper, session }) => helper.invitedAt || helper.remindedAt || told.has(session.id))
    .map(({ session }) => ({ date: session.date.toISOString(), time: session.time ?? null, grade: session.grade, text: helperText("invite", duty(student, session)) }));
}
