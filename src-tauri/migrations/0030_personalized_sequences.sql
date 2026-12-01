-- A campaign whose emails are written per lead rather than shared. The CSV's `email_1` is
-- the first email, `email_2` the first follow-up, and so on; each lead's copy is kept on
-- its own row so one lead's words never reach another.
--
-- Copy is keyed by `source_index` (the CSV column number), not by `position`, so moving or
-- deleting a step in the sequence editor cannot misalign a lead's bodies. `source_index`
-- also lives on `sequence_steps` for positions after the first touch; position 0 reads the
-- campaign's `first_source_index` (`email_1`, normally 1).
ALTER TABLE campaigns ADD COLUMN personalized INTEGER NOT NULL DEFAULT 0;
-- The CSV column the first email came from (`email_1` is 1). Position 0 has no
-- `sequence_steps` row of its own, so the campaign carries its source index.
ALTER TABLE campaigns ADD COLUMN first_source_index INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sequence_steps ADD COLUMN source_index INTEGER;

CREATE TABLE lead_step_copy (
  campaign_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  source_index INTEGER NOT NULL,
  subject TEXT,
  body_md TEXT,
  body_html TEXT,
  body_text TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, lead_id, source_index),
  FOREIGN KEY(campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
  FOREIGN KEY(lead_id) REFERENCES leads(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS lead_step_copy_lead ON lead_step_copy(campaign_id, lead_id);
