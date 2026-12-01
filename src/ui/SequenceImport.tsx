import { useMemo, useState } from "react";
import { importSequence } from "../lib/api";
import { renderEmailMarkdown } from "../lib/email";
import {
  detectEmailField,
  detectSequenceHeaders,
  rowValues,
  sequenceStepProblems,
  validateSequenceRows,
  type LeadMapping,
} from "../lib/leadImport";
import type { SequenceImportResult } from "../lib/types";
import { Input } from "./Input";
import { Select } from "./Select";

type SequenceImportProps = {
  /** The uploaded file's name, used as the campaign and list name until edited. */
  file: string;
  headers: string[];
  records: Record<string, unknown>[];
  mapping: LeadMapping;
  /** Feed a draft campaign already open, instead of creating a new one. */
  campaignId?: string;
  onDone: (result: SequenceImportResult) => void;
  onCancel: () => void;
  tell: (message: string) => void;
};

const defaultName = (file: string) => file.replace(/\.[^.]+$/, "").trim() || "Imported sequence";

/**
 * The import panel for a sheet whose `email_1`, `email_2`… columns hold each lead's own written
 * emails. One subject is set for the first email; every follow-up answers it as `Re:`. Rows
 * that are blank or still ask for a variable are listed and skipped, never imported.
 */
export function SequenceImport({
  file,
  headers,
  records,
  mapping,
  campaignId,
  onDone,
  onCancel,
  tell,
}: SequenceImportProps) {
  const sequence = useMemo(() => detectSequenceHeaders(headers), [headers]);
  const [name, setName] = useState(defaultName(file));
  const [list, setList] = useState(defaultName(file));
  const [subject, setSubject] = useState("");
  const [days, setDays] = useState(3);
  const [busy, setBusy] = useState(false);
  const [emailColumn, setEmailColumn] = useState(
    mapping.email ?? detectEmailField(headers) ?? ""
  );

  const effectiveMapping = useMemo<LeadMapping>(
    () => ({ ...mapping, email: emailColumn || undefined }),
    [mapping, emailColumn]
  );
  const rowProblems = useMemo(
    () => validateSequenceRows(records, sequence, effectiveMapping),
    [records, sequence, effectiveMapping]
  );
  const stepProblems = useMemo(
    () => sequenceStepProblems(records, sequence, effectiveMapping),
    [records, sequence, effectiveMapping]
  );
  const blockedRows = useMemo(() => new Set(rowProblems.map((problem) => problem.row)), [rowProblems]);
  // A blank or unresolved cell is one step that lead does not have; the row still imports.
  const skippedStepKeys = useMemo(
    () => new Set(stepProblems.map((problem) => `${problem.row}:${problem.sourceIndex}`)),
    [stepProblems]
  );
  const goodRows = useMemo(
    () =>
      records.reduce((count, _record, index) => {
        const row = index + 2;
        if (blockedRows.has(row)) return count;
        const usable = sequence.some((step) => !skippedStepKeys.has(`${row}:${step.sourceIndex}`));
        return usable ? count + 1 : count;
      }, 0),
    [records, sequence, blockedRows, skippedStepKeys]
  );
  const canImport = goodRows > 0 && !busy;

  const doImport = async () => {
    if (!canImport) return;
    setBusy(true);
    try {
      const steps = sequence.map((step, index) => ({
        position: index,
        source_index: step.sourceIndex,
        delay_minutes: index === 0 ? 0 : Math.max(0, Math.round(days)) * 1440,
        header: step.header,
      }));
      const rows = records
        .map((record, at) => ({ record, row: at + 2 }))
        .filter(({ row }) => !blockedRows.has(row))
        .flatMap(({ record, row }) => {
          const values = rowValues(record, effectiveMapping);
          const copies = sequence.flatMap((step, index) => {
            if (skippedStepKeys.has(`${row}:${step.sourceIndex}`)) return [];
            const body = String(record[step.header] ?? "");
            const rendered = renderEmailMarkdown(body, values);
            // A variable the renderer could not resolve (one with a space, say) leaves braces
            // behind. That step is skipped, exactly like an empty cell.
            if (rendered.html.includes("{{") || rendered.text.includes("{{")) return [];
            return [
              {
                position: index,
                body_md: body,
                body_html: rendered.html,
                body_text: rendered.text,
              },
            ];
          });
          // A row with no usable email at all is dropped; the rest import with the steps they
          // do have.
          if (copies.length === 0) return [];
          // The written emails are kept in `lead_step_copy`; leaving them in `custom_fields`
          // too would offer them as `{{variables}}` and store every body twice.
          const custom_fields = Object.fromEntries(
            Object.entries(record).filter(
              ([key]) => !sequence.some((step) => step.header === key)
            )
          );
          const optional = (field: "first_name" | "last_name" | "company" | "title") => {
            const column = effectiveMapping[field];
            return column ? String(record[column] ?? "") : undefined;
          };
          return [
            {
              email: effectiveMapping.email
                ? String(record[effectiveMapping.email] ?? "").trim()
                : "",
              first_name: optional("first_name"),
              last_name: optional("last_name"),
              company: optional("company"),
              title: optional("title"),
              custom_fields,
              copies,
            },
          ];
        });
      const result = await importSequence({
        campaign_id: campaignId,
        name: name.trim() || defaultName(file),
        list_name: list.trim() || defaultName(file),
        subject: subject.trim(),
        days_between: Math.max(0, Math.round(days)),
        steps,
        rows,
      });
      onDone(result);
    } catch (e) {
      tell(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="confirm-card mapcard" onMouseDown={(event) => event.stopPropagation()}>
      <h3>Personalized sequence</h3>
      <p>
        This sheet carries {sequence.length} written email{sequence.length === 1 ? "" : "s"} per
        lead: <code>{sequence.map((step) => step.header).join(", ")}</code>. Email 1 is the first
        touch; every follow-up answers the one before it in the same thread.
      </p>
      <div className="srow">
        <label htmlFor="seq-email">Email address column</label>
        <Select
          className="wide"
          label="Email address column"
          value={emailColumn}
          options={[
            { value: "", label: "Not in this sheet" },
            ...headers.map((header) => ({ value: header, label: header })),
          ]}
          onChange={setEmailColumn}
        />
      </div>
      <div className="srow">
        <label htmlFor="seq-name">Campaign name</label>
        <Input
          id="seq-name"
          className="wide"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="srow">
        <label htmlFor="seq-list">List name</label>
        <Input
          id="seq-list"
          className="wide"
          value={list}
          onChange={(event) => setList(event.target.value)}
        />
      </div>
      <div className="srow">
        <label htmlFor="seq-subject">First email subject (optional)</label>
        <Input
          id="seq-subject"
          className="wide"
          value={subject}
          placeholder="Set it here or in the sequence editor — {{ inserts a CSV column"
          onChange={(event) => setSubject(event.target.value)}
        />
      </div>
      <div className="srow">
        <label htmlFor="seq-days">Days between follow-ups</label>
        <Input
          id="seq-days"
          type="number"
          min={0}
          max={365}
          value={days}
          onChange={(event) => setDays(Number(event.target.value) || 0)}
        />
      </div>
      <ul className="muted seqsteps">
        {sequence.map((step, index) => (
          <li key={step.sourceIndex}>
            {index === 0 ? "Email 1" : `Follow-up ${index}`} ← <code>{step.header}</code>
          </li>
        ))}
      </ul>
      {rowProblems.length > 0 && (
        <div className="seqproblems">
          <b>
            {rowProblems.length} row{rowProblems.length === 1 ? "" : "s"} will be skipped
          </b>
          <ul>
            {rowProblems.slice(0, 5).map((problem) => (
              <li key={`${problem.row}-${problem.reason}`}>
                Row {problem.row} ({problem.email || "no email"}): {problem.reason}
              </li>
            ))}
            {rowProblems.length > 5 && <li>…and {rowProblems.length - 5} more</li>}
          </ul>
        </div>
      )}
      {stepProblems.length > 0 && (
        <div className="seqproblems">
          <b>
            {stepProblems.length} step{stepProblems.length === 1 ? "" : "s"} will be skipped — those
            leads still import
          </b>
          <ul>
            {stepProblems.slice(0, 5).map((problem) => (
              <li key={`${problem.row}-${problem.sourceIndex}`}>
                Row {problem.row} ({problem.email}): email_{problem.sourceIndex} — {problem.reason}
              </li>
            ))}
            {stepProblems.length > 5 && <li>…and {stepProblems.length - 5} more</li>}
          </ul>
        </div>
      )}
      <div className="confirm-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!canImport} onClick={doImport}>
          {busy ? "Importing…" : `Import ${goodRows} of ${records.length} leads`}
        </button>
      </div>
    </div>
  );
}
