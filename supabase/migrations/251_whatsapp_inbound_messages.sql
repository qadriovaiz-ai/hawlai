-- 251: each WhatsApp message handled once — F0 of
-- docs/PLAN-WHATSAPP-SOCIAL-POSTS.md, 29 November 2026.
--
-- THE BUG, READ FROM THE LIVE RECORDS (28 Nov 2026): the owner sent
-- "Lavender candle pr ek instagram post banao" ONCE. The WhatsApp chat's
-- memory holds it five times, each with a different caption, and five
-- content runs sit 20-35 seconds apart in api_usage_logs. The webhook did
-- all its work before answering Meta; Meta took the silence for a failed
-- delivery and sent the same message again, and nothing remembered which
-- messages had been handled.
--
-- A message's id (Meta's "wamid…") is written here BEFORE any work. A
-- second delivery of the same id finds it taken and does nothing.
--
-- ONLY THE SERVER TOUCHES IT: RLS on, no policies, anon/authenticated
-- revoked — as migration 250.
--
-- RUN BY HAND. ONE Run: the check, the change and the assertion in one
-- transaction.

begin;

do $$
begin
  if to_regclass('public.whatsapp_inbound_messages') is not null then
    raise exception 'whatsapp_inbound_messages already exists';
  end if;
end $$;

create table whatsapp_inbound_messages (
  -- The provider's own id for the message. The primary key IS the claim:
  -- a second insert of the same id fails, and that failure means "already
  -- handled".
  message_id text primary key check (char_length(message_id) between 1 and 200),
  received_at timestamptz not null default now()
);

-- For clearing old rows later; a message id is only worth remembering for
-- as long as a provider might re-send it (Meta retries for up to 7 days).
create index whatsapp_inbound_messages_received_at on whatsapp_inbound_messages (received_at);

alter table whatsapp_inbound_messages enable row level security;
revoke all on whatsapp_inbound_messages from anon, authenticated;

comment on table whatsapp_inbound_messages is
  'WhatsApp message ids already handled, claimed before any work so a re-sent delivery is not acted on twice (F0). Server-only: RLS on, no policies.';

-- ASSERT, inside the transaction.
do $$
declare
  rls boolean;
  policies int;
  anon_privs int;
begin
  select relrowsecurity into rls from pg_class where oid = 'public.whatsapp_inbound_messages'::regclass;
  if not rls then raise exception 'RLS is not enabled'; end if;
  select count(*) into policies from pg_policies where tablename = 'whatsapp_inbound_messages';
  if policies <> 0 then raise exception 'expected no policies, found %', policies; end if;
  select count(*) into anon_privs from information_schema.role_table_grants
    where table_name = 'whatsapp_inbound_messages' and grantee in ('anon', 'authenticated');
  if anon_privs <> 0 then raise exception 'anon/authenticated still hold % privileges', anon_privs; end if;
end $$;

commit;

-- ---- VERIFY, after running (read only) -----------------------------------
--
--   select relrowsecurity from pg_class where oid = 'public.whatsapp_inbound_messages'::regclass;
--   -- Expected: true
--
--   select grantee, privilege_type from information_schema.role_table_grants
--   where table_name = 'whatsapp_inbound_messages' order by 1, 2;
--   -- Expected: no rows for anon or authenticated.
