"use client";

import { useState } from "react";
import { ScanLine, Search } from "lucide-react";
import type { FamilyRecipient } from "@/lib/push-families";
import { FamilyCardScanner } from "./FamilyCardScanner";
import { Button, Field, Note, fieldClass } from "./ui";

export function FamilyRecipientPicker({ students, selected, onChange }: {
  students: FamilyRecipient[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [batch, setBatch] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const chosen = new Set(selected);
  const grades = [...new Set(students.map((s) => s.grade))].sort((a, b) => a - b);
  const batches = new Map(students.flatMap((s) => s.batchId && s.batch ? [[s.batchId, s.batch] as const] : []));
  const query = search.trim().toLowerCase();
  const matches = students.filter((s) =>
    (!selectedOnly || chosen.has(s.id)) && (!grade || String(s.grade) === grade) && (!batch || s.batchId === batch)
    && (!query || s.name.toLowerCase().includes(query) || s.registrationNumber?.toLowerCase().includes(query)),
  );
  const reachable = students.filter((s) => chosen.has(s.id) && s.reachable).length;
  const visible = scanning ? students.filter((s) => chosen.has(s.id)) : matches;

  function selectCard(id: string) {
    const student = students.find((s) => s.id === id);
    if (!student) {
      setFeedback({ tone: "error", text: "This student is missing from the list. Refresh the roster and scan again." });
      return;
    }
    const alreadySelected = chosen.has(id);
    if (!alreadySelected) onChange([...selected, id]);
    setFeedback({ tone: "success", text: alreadySelected ? `${student.name} is already selected.` : `Selected ${student.name}.` });
  }

  return (
    <fieldset className="space-y-3 rounded-[var(--field-radius)] border border-line p-4">
      <legend className="px-1 text-sm font-semibold">Choose students</legend>
      <div className="grid grid-cols-2 gap-2">
        <Button aria-pressed={!scanning} variant={scanning ? "secondary" : "primary"} onClick={() => { setScanning(false); setFeedback(null); }}>
          <Search size={16} aria-hidden /> Manual search
        </Button>
        <Button aria-pressed={scanning} variant={scanning ? "primary" : "secondary"} onClick={() => { setScanning(true); setFeedback(null); }}>
          <ScanLine size={16} aria-hidden /> Scan QR card
        </Button>
      </div>
      {feedback && <Note tone={feedback.tone}>{feedback.text}</Note>}
      {scanning ? (
        <>
          <p className="text-sm text-muted-foreground">Hold each student card in front of the camera to add its student.</p>
          <FamilyCardScanner
            onStudent={selectCard}
            onError={(text) => setFeedback({ tone: "error", text })}
            onCameraError={() => {
              setScanning(false);
              setFeedback({ tone: "error", text: "Could not open the camera. Allow camera access and try again, or search below." });
            }}
          />
          <p className="text-sm font-semibold">Selected students</p>
        </>
      ) : (
        <div className="space-y-3">
          <Field label="Search by name or registration number">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} className={fieldClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Grade">
              <select value={grade} onChange={(e) => setGrade(e.target.value)} className={fieldClass}>
                <option value="">All grades</option>
                {grades.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Field>
            <Field label="Batch">
              <select value={batch} onChange={(e) => setBatch(e.target.value)} className={fieldClass}>
                <option value="">All batches</option>
                {[...batches].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" disabled={!matches.some((s) => !chosen.has(s.id))} onClick={() => onChange([...new Set([...selected, ...matches.map((s) => s.id)])])}>Select all {matches.length} shown</Button>
            <Button variant="secondary" disabled={!selected.length} onClick={() => onChange([])}>Clear selection</Button>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedOnly} onChange={(e) => setSelectedOnly(e.target.checked)} /> Show selected only</label>
          </div>
        </div>
      )}
      <div className="max-h-56 overflow-y-auto rounded-[var(--field-radius)] border border-line">
        {visible.map((s) => (
          <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
            <input type="checkbox" checked={chosen.has(s.id)} onChange={(e) => onChange(e.target.checked ? [...selected, s.id] : selected.filter((id) => id !== s.id))} />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{s.name}</span>
              <span className="block text-xs text-muted-foreground">{[s.registrationNumber, `Grade ${s.grade}`, s.batch, s.reachable ? "Device linked" : "No linked device"].filter(Boolean).join(" · ")}</span>
            </span>
          </label>
        ))}
        {!visible.length && <p className="p-3 text-sm text-muted-foreground">{scanning ? "No students selected yet." : "No students match these filters."}</p>}
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground">{selected.length} selected · {reachable} with a linked device. Each linked device receives one copy.</p>
    </fieldset>
  );
}
