-- 252: the WhatsApp message an approval's buttons are on — 29 Nov 2026.
--
-- When Hawlai sends an approval card with buttons, Meta returns its own id
-- for that message. A tap comes back carrying the same id (context.id), and
-- the tap is only acted on if it matches the id stored here — so a button
-- on an older or forwarded copy of a card does nothing.
--
-- NULLABLE, NO DEFAULT, NOTHING ELSE TOUCHED. No status is added: the
-- existing pending/approved/rejected/expired check (migration 207) stays as
-- it is. Until this runs, the code sends the typed-code card instead of
-- buttons (it probes for the column first), so nothing breaks either way.

alter table public.pending_approvals
  add column if not exists whatsapp_message_id text;

comment on column public.pending_approvals.whatsapp_message_id is
  'Meta''s id of the latest WhatsApp card with buttons for this approval. A tap is acted on only when its context.id equals this.';

-- Verify (run after): one row, type text, nullable.
-- select column_name, data_type, is_nullable
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'pending_approvals' and column_name = 'whatsapp_message_id';
