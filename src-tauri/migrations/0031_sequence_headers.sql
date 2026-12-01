-- The CSV columns a personalized campaign can draw a step's body from, in the order the
-- sheet carried them: `[{"source_index": 1, "header": "email_1"}, ...]`. The sequence editor
-- uses this list to let a person pick which column writes each step, rather than being stuck
-- with the mapping the import guessed.
ALTER TABLE campaigns ADD COLUMN sequence_headers TEXT;
