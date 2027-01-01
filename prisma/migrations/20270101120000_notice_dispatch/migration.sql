-- ZP-1668, checkpoint 19: a try is written down BEFORE the sender is asked ('STARTED'), so a message that went out while the
-- result could not be written is found again and checked, never sent a second time. Additive; same status as the one before.
-- Undo: put the two checks back as in 20270101100000_notice_delivery (only when no 'STARTED' row exists).
ALTER TABLE "OwnerMessageAttempt" DROP CONSTRAINT "OwnerMessageAttempt_outcome_check", DROP CONSTRAINT "OwnerMessageAttempt_problem_check";
ALTER TABLE "OwnerMessageAttempt" ADD CONSTRAINT "OwnerMessageAttempt_outcome_check" CHECK ("outcome" IN ('STARTED', 'SENT', 'FAILED', 'UNKNOWN')),
  ADD CONSTRAINT "OwnerMessageAttempt_problem_check" CHECK (("outcome" IN ('SENT', 'STARTED')) = ("problem" IS NULL)),
  -- What went wrong is one word from the program's own list, never the sender's text: that can carry an address.
  ADD CONSTRAINT "OwnerMessageAttempt_problem_code_check" CHECK ("problem" IS NULL OR "problem" ~ '^[a-z-]{1,30}$') NOT VALID;
