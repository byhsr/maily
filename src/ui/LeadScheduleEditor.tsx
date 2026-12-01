import { useEffect, useMemo, useState } from "react";
import { leadSchedule, updateLeadStepCopy } from "../lib/api";
import { previewEmailMarkdown, renderEmailMarkdown } from "../lib/email";
import { stepLabel, whenAt } from "../lib/followups";
import { missingVariables } from "../lib/logic";
import type { LeadSchedule, LeadScheduleStep } from "../lib/types";

type LeadScheduleEditorProps = {
  campaignId: string;
  leadId: string;
  onClose: () => void;
  onSaved: () => void;
  tell: (message: string) => void;
};

/**
 * One lead's first email and follow-ups, as they will actually go out. An imported sequence has
 * a different body for every person, so changing a scheduled email means changing this lead's
 * copy — never the whole campaign's. A step that has already gone out is shown read-only.
 */
export function LeadScheduleEditor({
  campaignId,
  leadId,
  onClose,
  onSaved,
  tell,
}: LeadScheduleEditorProps) {
  const [schedule, setSchedule] = useState<LeadSchedule | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    leadSchedule(campaignId, leadId)
      .then((data) => {
        setSchedule(data);
        setDrafts(
          Object.fromEntries(
            data.steps
              .filter((step) => step.personalized && !step.sent && !step.passed)
              .map((step) => [step.position, step.body_md ?? ""])
          )
        );
      })
      .catch((e) => setError(String(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, leadId]);

  /** What this lead's `{{variables}}` resolve to, using the same rule the sender does: the
   *  lead's own columns first, then every header the import kept. */
  const values = useMemo(() => {
    const found: Record<string, string> = {};
    if (!schedule) return found;
    for (const [key, value] of Object.entries(schedule.lead.custom_fields)) {
      if (value !== null && value !== undefined) found[key] = String(value);
    }
    for (const key of ["email", "first_name", "last_name", "company", "title", "website", "list_name"] as const) {
      const value = schedule.lead[key];
      if (value) found[key] = String(value);
    }
    return found;
  }, [schedule]);

  const save = async (step: LeadScheduleStep) => {
    setError("");
    const body = drafts[step.position] ?? "";
    if (!body.trim()) {
      setError(`${stepLabel(step.position)} has no message`);
      return;
    }
    const missing = missingVariables(body, values);
    if (missing.length) {
      setError(
        `${stepLabel(step.position)} still asks for ${missing
          .map((key) => `{{${key}}}`)
          .join(", ")} — give it a value before saving`
      );
      return;
    }
    const rendered = renderEmailMarkdown(body, values);
    setBusy(String(step.position));
    try {
      await updateLeadStepCopy(
        campaignId,
        leadId,
        step.position,
        body,
        rendered.html,
        rendered.text
      );
      await load();
      onSaved();
      tell(`${stepLabel(step.position)} saved for ${schedule?.lead.email ?? "this lead"}.`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="confirm" onMouseDown={onClose}>
      <div className="confirm-card mapcard" onMouseDown={(event) => event.stopPropagation()}>
        <h3>Personalize {schedule?.lead.email ?? "this lead"}</h3>
        <p className="muted">
          Only this lead's copy changes. A sent email stays exactly as it went out.
        </p>
        {error && <p className="mdvar">{error}</p>}
        {!schedule && !error && <p className="muted">Loading…</p>}
        {schedule?.steps.map((step) => (
          <div className="seqfield" key={step.position}>
            <span className="seqlabel">
              {stepLabel(step.position)}
              {step.sent ? " · sent" : step.due_at ? ` · ${whenAt(step.due_at)}` : ""}
            </span>
            {!step.personalized ? (
              <p className="muted">Shared step — edit it in the sequence above.</p>
            ) : step.sent ? (
              <p className="muted">Already sent.</p>
            ) : step.passed ? (
              <p className="muted">Skipped — the sequence has already moved past this step.</p>
            ) : (
              <>
                {!step.has_copy && (
                  <p className="muted">
                    No email in the CSV for this lead — this step will be skipped unless you write
                    one.
                  </p>
                )}
                <textarea
                  className="seqbody"
                  value={drafts[step.position] ?? ""}
                  aria-label={`${stepLabel(step.position)} message`}
                  onChange={(event) =>
                    setDrafts((current) => ({ ...current, [step.position]: event.target.value }))
                  }
                />
                <details>
                  <summary>Preview</summary>
                  <div
                    className="fufpreview mdarticle"
                    dangerouslySetInnerHTML={{
                      __html: previewEmailMarkdown(drafts[step.position] ?? "", values),
                    }}
                  />
                </details>
                <div className="seqtools">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy === String(step.position)}
                    onClick={() => save(step)}
                  >
                    {busy === String(step.position) ? "Saving…" : `Save ${stepLabel(step.position)}`}
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        <div className="confirm-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
