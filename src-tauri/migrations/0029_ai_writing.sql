-- Which emails an agent should write, and where its output is staged for review. The
-- first touch lives on the campaign, each follow-up on its own step, and every proposal
-- is filed against the exact lead and step it was written for so the sender can find it.
ALTER TABLE campaigns ADD COLUMN ai_write INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sequence_steps ADD COLUMN ai_draft INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_drafts ADD COLUMN step_position INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS email_drafts_step ON email_drafts(campaign_id, lead_id, step_position, state);
