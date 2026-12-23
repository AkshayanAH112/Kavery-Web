import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { sortByIndexNumber } from "@/lib/keda/server";

const { students: S, batches: B, pushSubscriptions: P } = schema;

/** Only the fields needed to identify a student in the administrator's picker. */
export async function listFamilyRecipients() {
  const db = getDb();
  const [students, devices] = await Promise.all([
    db.select({ id: S.id, name: S.name, registrationNumber: S.registrationNumber, grade: S.grade, batchId: B.id, batch: B.name })
      .from(S).leftJoin(B, eq(S.batchId, B.id)).where(eq(S.isActive, true)),
    db.select({ studentIds: P.studentIds }).from(P).where(sql`${P.studentIds} != '[]'`),
  ]);
  const linked = new Set(devices.flatMap((device) => device.studentIds));
  return sortByIndexNumber(students).map((student) => ({ ...student, reachable: linked.has(student.id) }));
}

export type FamilyRecipient = Awaited<ReturnType<typeof listFamilyRecipients>>[number];

export async function activeRecipientIds(ids: string[]) {
  // One JSON parameter also works for grades exceeding D1's bound parameter limit.
  const rows = await getDb().select({ id: S.id }).from(S)
    .where(sql`${S.isActive} = 1 and ${S.id} in (select value from json_each(${JSON.stringify(ids)}))`);
  return rows.map((r) => r.id);
}

export async function validateRecipients(ids: string[] | undefined) {
  if (!ids) return null;
  if ((await activeRecipientIds(ids)).length === ids.length) return null;
  return Response.json({ error: "A selected student is no longer active. Refresh the roster and select the recipients again." }, { status: 400 });
}
