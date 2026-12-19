-- Acceptance can confirm an area difference after the original finish.
ALTER TABLE segments ADD COLUMN finish_variance_confirmed boolean;

-- Older accepted disputes with a true flag lost the original value.
-- Leave only those ambiguous finishes unknown when checking a replay.
UPDATE segments
SET finish_variance_confirmed = variance_confirmed
WHERE ended_at IS NOT NULL AND (acceptance_note IS NULL OR NOT variance_confirmed);
