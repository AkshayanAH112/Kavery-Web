"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, CheckCircle2, MessageCircle, Plus, Search, Send, Trash2, UserPlus, X } from "lucide-react";
import type { HelperMessageDoc, HelperPanel } from "@/lib/keda/helpers";
import { HELPER_KIND_LABELS, helperText, type HelperKind } from "@/lib/keda/helper-text";
import { whatsappMessage, whatsappNumber } from "@/lib/keda/meeting-text";
import { searchText } from "@/lib/keda/bamini";
import { fromColomboInput, toColomboInput } from "@/lib/dates";
import { ConfirmDialog, Modal } from "@/components/console/confirm-dialog";
import { Badge, Button, Card, CardHeader, EmptyState, Note, fieldClass } from "@/components/console/ui";

type Helper = HelperPanel["helpers"][number];
type Candidate = HelperPanel["candidates"][number];
type History = Candidate["history"];
type Flash = { tone: "success" | "error"; text: string };

const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Colombo", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short" });
/** A `datetime-local` value (Sri Lanka time) said the same way as the list says it. */
const inputWhen = (value: string) => {
  const at = fromColomboInput(value);
  return at ? when(at.getTime()) : value;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function historyLine(h: History) {
  if (h.invited === 0) return "Not asked before";
  return `Asked ${plural(h.invited, "time")} · came ${h.came}${h.missed ? ` · missed ${h.missed}` : ""}${h.last ? ` · last ${shortDay(h.last)}` : ""}`;
}

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "That didn't work. Try again.");
  return data;
}

/**
 * The class page's parent helpers: staff choose families by their child, set the
 * invitation and reminders for the times they want, and mark who came. Only those
 * families are notified, and none of it touches the children's attendance.
 */
export default function ClassHelpers({ classId, classDate, classTime, grade }: { classId: string; classDate: string; classTime: string | null; grade: number }) {
  const base = `/api/classes/${classId}/helpers`;
  const [data, setData] = useState<HelperPanel | null>(null);
  // When the panel last loaded: "the class has started" is judged then, not on every render.
  const [loadedAt, setLoadedAt] = useState(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [picking, setPicking] = useState(false);
  const [composing, setComposing] = useState<{ kind: HelperKind; message?: HelperMessageDoc } | null>(null);
  const [removing, setRemoving] = useState<Helper | null>(null);
  const [closing, setClosing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData((await call(base, "GET")) as unknown as HelperPanel);
      setLoadedAt(Date.now());
    } catch (e) {
      setFlash({ tone: "error", text: (e as Error).message });
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(work: () => Promise<string | void>) {
    try {
      const text = await work();
      setFlash(text ? { tone: "success", text } : null);
    } catch (e) {
      setFlash({ tone: "error", text: (e as Error).message });
    }
    await load();
  }

  const mark = (h: Helper, present: boolean) =>
    act(async () => {
      // Pressing the choice already made takes it back to "not marked".
      const value = (present ? h.status === "came" : h.status === "missed") ? null : present;
      await call(`${base}/${h.studentId}`, "PATCH", { present: value });
    });

  const remove = (h: Helper) =>
    act(async () => {
      setRemoving(null);
      const d = await call(`${base}/${h.studentId}`, "DELETE");
      return d.wasInvited ? `${h.name}'s family was removed. They already have the invitation on their phone, so let them know they are not needed.` : `${h.name}'s family was removed.`;
    });

  const closeRest = () =>
    act(async () => {
      setClosing(false);
      const d = await call(base, "PATCH", { action: "close" });
      return `${plural(Number(d.markedMissed ?? 0), "helper")} marked as didn't come. A family that has now missed two duties in a row is sent a note asking them to tell KEDA when they can't come.`;
    });

  const sendNow = (m: HelperMessageDoc) =>
    act(async () => {
      const d = (await call(`${base}/messages/${m.id}`, "PATCH", { action: "send" })) as { result?: { families: number; reached: number } };
      return reachedText(m.kind, d.result);
    });

  const deleteMessage = (m: HelperMessageDoc) =>
    act(async () => {
      await call(`${base}/messages/${m.id}`, "DELETE");
      return `${HELPER_KIND_LABELS[m.kind]} deleted.`;
    });

  if (!data)
    return (
      <Card className="p-6">
        <CardHeader title="Parent helpers" />
        {flash ? <div className="mt-4"><Note tone="error">{flash.text}</Note></div> : <p className="mt-4 text-muted-foreground">Loading…</p>}
      </Card>
    );

  const { helpers, candidates, messages } = data;
  const unmarked = helpers.filter((h) => h.status === "unmarked").length;
  const classStarted = loadedAt >= new Date(classDate).getTime();
  const sample = helperText("invite", { name: helpers[0]?.name ?? "<child's name>", grade, date: classDate, time: classTime });

  return (
    <Card className="p-6">
      <CardHeader
        title="Parent helpers"
        description="Parents asked to help with supervision and arrangements at this class. Only their own families are notified, and this never affects the children's attendance."
        action={
          <Button onClick={() => setPicking(true)} disabled={candidates.length === 0}>
            <UserPlus size={16} aria-hidden /> Add helpers
          </Button>
        }
      />

      {flash && (
        <div className="mt-4">
          <Note tone={flash.tone}>{flash.text}</Note>
        </div>
      )}

      <div className="mt-5">
        {helpers.length === 0 ? (
          <EmptyState title="No helpers yet">Choose parents through their child on this class&apos;s roster, then set when they are notified.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {helpers.map((h) => (
              <HelperRow key={h.studentId} helper={h} onMark={(present) => void mark(h, present)} onRemove={() => setRemoving(h)} />
            ))}
          </ul>
        )}
        {unmarked > 0 && classStarted && (
          <Button variant="secondary" className="mt-3" onClick={() => setClosing(true)}>
            Mark the rest as didn&apos;t come
          </Button>
        )}
      </div>

      <div className="mt-8 border-t border-line pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-semibold">
            <BellRing size={16} aria-hidden /> Notifications to helpers
          </h3>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setComposing({ kind: "invite" })}>
              <Plus size={16} aria-hidden /> Invitation
            </Button>
            <Button variant="secondary" onClick={() => setComposing({ kind: "reminder" })}>
              <Plus size={16} aria-hidden /> Reminder
            </Button>
          </div>
        </div>
        {messages.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing set yet. Add the invitation and any reminders, each for the time you want it to reach parents.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {messages.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {HELPER_KIND_LABELS[m.kind]} <span className="font-normal text-muted-foreground">· {when(m.status === "sent" && m.sentAt ? m.sentAt : m.sendAt)}</span>
                  </p>
                  <p className="mt-1">
                    {m.status === "sent" ? (
                      <Badge tone="ok">Sent · reached {m.reached ?? 0} of {plural(m.families ?? 0, "family", "families")}</Badge>
                    ) : m.status === "missed" ? (
                      <Badge tone="danger">Not sent: the app could not send it at that time</Badge>
                    ) : (
                      <Badge>Scheduled</Badge>
                    )}
                  </p>
                </div>
                {m.status !== "sent" && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => void sendNow(m)} disabled={helpers.length === 0}>
                      <Send size={16} aria-hidden /> Send now
                    </Button>
                    <Button variant="secondary" onClick={() => setComposing({ kind: m.kind, message: m })}>
                      Change time
                    </Button>
                    <Button variant="danger" onClick={() => void deleteMessage(m)} aria-label={`Delete ${HELPER_KIND_LABELS[m.kind].toLowerCase()}`}>
                      <Trash2 size={16} aria-hidden />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-muted-foreground">
          The invitation goes to helpers not invited yet; a helper added after it has gone out gets theirs straight away. A reminder goes to every helper not marked yet. A family that has not
          turned on notifications on the parent page can only be reached by phone or WhatsApp.
        </p>
      </div>

      {picking && (
        <PickHelpers
          candidates={candidates}
          onClose={() => setPicking(false)}
          onAdd={(ids) =>
            act(async () => {
              setPicking(false);
              const d = await call(base, "POST", { studentIds: ids });
              const added = Number(d.added ?? 0);
              return `${plural(added, "family", "families")} added.${d.invitedNow ? " The invitation has already gone out, so it is being sent to them now." : messages.some((m) => m.kind === "invite") ? "" : " Add an invitation to tell them."}`;
            })
          }
        />
      )}

      {composing && (
        <ComposeMessage
          kind={composing.kind}
          message={composing.message}
          sample={composing.kind === "invite" ? sample : helperText("reminder", { name: "", grade, date: classDate, time: classTime })}
          families={composing.kind === "invite" ? helpers.filter((h) => !h.invitedAt).length : unmarked}
          onClose={() => setComposing(null)}
          onSave={(sendAt) =>
            act(async () => {
              setComposing(null);
              if (composing.message) {
                await call(`${base}/messages/${composing.message.id}`, "PATCH", { sendAt });
                return `${HELPER_KIND_LABELS[composing.kind]} moved to ${inputWhen(sendAt ?? "")}.`;
              }
              const d = (await call(`${base}/messages`, "POST", { kind: composing.kind, sendAt })) as { result?: { families: number; reached: number } | null };
              return sendAt === null ? reachedText(composing.kind, d.result ?? undefined) : `${HELPER_KIND_LABELS[composing.kind]} set for ${inputWhen(sendAt)}.`;
            })
          }
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
        title={`Remove ${removing?.name ?? ""}'s family?`}
        description={removing?.invitedAt ? "They already have the invitation on their phone; it cannot be taken back. Let them know they are not needed." : "They have not been notified yet."}
        confirmLabel="Remove"
        tone="danger"
      />
      <ConfirmDialog
        open={closing}
        onClose={() => setClosing(false)}
        onConfirm={() => void closeRest()}
        title="Mark the rest as didn't come?"
        description={`${plural(unmarked, "helper")} not marked yet will be recorded as didn't come. You can still correct any of them afterwards.`}
        confirmLabel="Mark as didn't come"
      />
    </Card>
  );
}

function reachedText(kind: HelperKind, result?: { families: number; reached: number }) {
  if (!result || result.families === 0) return `${HELPER_KIND_LABELS[kind]} sent, but there was no family left to send it to.`;
  const missed = result.families - result.reached;
  return `${HELPER_KIND_LABELS[kind]} sent. It reached ${result.reached} of ${plural(result.families, "family", "families")}.${missed ? ` ${plural(missed, "family", "families")} could not be reached by notification: contact them by phone or WhatsApp.` : ""}`;
}

function HelperRow({ helper: h, onMark, onRemove }: { helper: Helper; onMark: (present: boolean) => void; onRemove: () => void }) {
  const phone = whatsappNumber(h.whatsapp || h.guardianPhone);
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {h.name}
          {h.registrationNumber && <span className="ml-2 text-sm font-normal text-muted-foreground">{h.registrationNumber}</span>}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {h.invitedAt ? <Badge tone="ok">Invitation delivered {when(h.invitedAt)}</Badge> : h.reachable ? <Badge>Not notified yet</Badge> : <Badge tone="warn">Notifications off</Badge>}
          {h.remindedAt && <Badge tone="ok">Reminded {when(h.remindedAt)}</Badge>}
          <span>{historyLine(h.history)}</span>
        </div>
        {(h.guardianName || h.guardianPhone) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {[h.guardianName, h.guardianPhone].filter(Boolean).join(" · ")}
            {phone && (
              <a
                href={`https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage(h.text))}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-1 font-semibold text-fg underline underline-offset-2"
              >
                <MessageCircle size={14} aria-hidden /> WhatsApp the invitation
              </a>
            )}
          </p>
        )}
      </div>
      <div className="flex gap-2" role="group" aria-label={`Parent of ${h.name}`}>
        <button
          type="button"
          aria-pressed={h.status === "came"}
          onClick={() => onMark(true)}
          className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--field-radius)] border px-3 text-sm font-semibold transition-colors ${h.status === "came" ? "border-ok bg-ok text-white" : "border-line bg-surface text-fg hover:bg-muted"}`}
        >
          <CheckCircle2 size={16} aria-hidden /> Came
        </button>
        <button
          type="button"
          aria-pressed={h.status === "missed"}
          onClick={() => onMark(false)}
          className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--field-radius)] border px-3 text-sm font-semibold transition-colors ${h.status === "missed" ? "border-danger bg-danger text-white" : "border-line bg-surface text-fg hover:bg-muted"}`}
        >
          <X size={16} aria-hidden /> Didn&apos;t come
        </button>
        <Button variant="danger" onClick={onRemove} aria-label={`Remove ${h.name}'s family from helpers`}>
          <Trash2 size={16} aria-hidden />
        </Button>
      </div>
    </li>
  );
}

function PickHelpers({ candidates, onClose, onAdd }: { candidates: Candidate[]; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const shown = useMemo(() => {
    const q = searchText(query.trim());
    return candidates.filter((c) => !q || searchText(c.name).includes(q) || (c.registrationNumber ?? "").toLowerCase().includes(q.toLowerCase()));
  }, [candidates, query]);
  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Add parent helpers"
      description="Choose the children whose parents you want to ask. Each line shows how often that family has been asked before."
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={chosen.size === 0} onClick={() => onAdd([...chosen])}>
            {chosen.size === 0 ? "Add helpers" : `Add ${plural(chosen.size, "family", "families")}`}
          </Button>
        </>
      }
    >
      <label className="relative mt-4 block">
        <span className="sr-only">Find a student</span>
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or index number" className={`${fieldClass} pl-9`} />
      </label>
      <ul className="mt-3 max-h-[50dvh] divide-y divide-line overflow-y-auto rounded-[var(--field-radius)] border border-line">
        {shown.map((c) => (
          <li key={c.studentId}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={chosen.has(c.studentId)} onChange={() => toggle(c.studentId)} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">
                  {c.name}
                  {c.registrationNumber && <span className="ml-2 text-sm font-normal text-muted-foreground">{c.registrationNumber}</span>}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  {historyLine(c.history)}
                  {!c.reachable && <Badge tone="warn">Notifications off</Badge>}
                </span>
              </span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="p-6 text-center text-muted-foreground">Nobody matches.</li>}
      </ul>
    </Modal>
  );
}

function ComposeMessage({
  kind,
  message,
  sample,
  families,
  onClose,
  onSave,
}: {
  kind: HelperKind;
  message?: HelperMessageDoc;
  sample: { ta: string; en: string };
  families: number;
  onClose: () => void;
  onSave: (sendAt: string | null) => void;
}) {
  const [at, setAt] = useState(message ? toColomboInput(message.sendAt) : "");
  const [now, setNow] = useState(false);
  const label = HELPER_KIND_LABELS[kind];
  const ready = now || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at);

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={message ? `Change when the ${label.toLowerCase()} goes out` : `New ${label.toLowerCase()} to helpers`}
      description={
        kind === "invite"
          ? `Goes to helpers not invited yet (${plural(families, "family", "families")} at the moment), and to anyone you add before it is sent.`
          : `Goes to every helper not marked yet when it is sent (${plural(families, "family", "families")} at the moment).`
      }
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={!ready} onClick={() => onSave(now ? null : at)}>
            {now ? "Send now" : message ? "Save time" : `Set ${label.toLowerCase()}`}
          </Button>
        </>
      }
    >
      <div className="mt-4 space-y-4">
        {!message && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-4 w-4" checked={now} onChange={(e) => setNow(e.target.checked)} />
            <span className="font-semibold">Send it now</span>
          </label>
        )}
        {!now && (
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Date and time (Sri Lanka)</span>
            <input type="datetime-local" className={fieldClass} value={at} onChange={(e) => setAt(e.target.value)} />
          </label>
        )}
        <div className="rounded-[var(--field-radius)] bg-muted p-4 text-sm">
          <p className="font-semibold">What parents read{kind === "invite" ? " (with their own child's name)" : ""}</p>
          <p lang="ta" className="mt-2 leading-relaxed">
            {sample.ta}
          </p>
          <p lang="en" className="mt-2 leading-relaxed text-muted-foreground">
            {sample.en}
          </p>
        </div>
      </div>
    </Modal>
  );
}
