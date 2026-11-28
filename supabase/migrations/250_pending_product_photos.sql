-- 250: a product photo waiting for its words — O3 of
-- docs/PLAN-PHOTO-PRODUCTS.md, 28 November 2026.
--
-- THE FOUNDER'S ASK (decision C): an owner who sends a photo without a
-- usable caption should be able to say what it is in the NEXT message
-- ("ye Lavender candle ki photo hai", "Tote bag ₹499") instead of sending
-- the photo again. The photo is stored once and kept here for 30 minutes.
--
-- ONLY THE SERVER TOUCHES IT. Row level security is on with NO policies,
-- and every grant to anon and authenticated is revoked — the service role
-- (which bypasses RLS) is the only reader and writer. The 2026-09 audit
-- found anon holding TRUNCATE on a table; that is not repeated here.
--
-- RUN BY HAND, as every migration here is. ONE Run: the check, the change
-- and the assertion in one transaction.

begin;

do $$
begin
  if to_regclass('public.pending_product_photos') is not null then
    raise exception 'pending_product_photos already exists';
  end if;
end $$;

create table pending_product_photos (
  id uuid primary key default gen_random_uuid(),
  dealership_id uuid not null references dealerships(id) on delete cascade,
  -- Where the photo came from, and the conversation it belongs to there:
  -- the owner's phone number on WhatsApp, the chat conversation's id on
  -- the dashboard. A photo is only ever claimed by its own conversation.
  channel text not null check (channel in ('whatsapp', 'web')),
  channel_ref text not null check (char_length(channel_ref) between 1 and 100),
  image_url text not null check (image_url like 'https://%' and char_length(image_url) <= 2000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  -- Set when a later message used it (a product added, or a card made).
  used_at timestamptz
);

create index pending_product_photos_lookup
  on pending_product_photos (dealership_id, channel, channel_ref, created_at desc);

alter table pending_product_photos enable row level security;
revoke all on pending_product_photos from anon, authenticated;

comment on table pending_product_photos is
  'A product photo sent without a usable caption, kept 30 minutes so the owner''s next message can say what it is (O3). Server-only: RLS on, no policies.';

-- ASSERT, inside the transaction.
do $$
declare
  rls boolean;
  policies int;
  anon_privs int;
  checks int;
begin
  select relrowsecurity into rls from pg_class where oid = 'public.pending_product_photos'::regclass;
  if not rls then raise exception 'RLS is not enabled'; end if;
  select count(*) into policies from pg_policies where tablename = 'pending_product_photos';
  if policies <> 0 then raise exception 'expected no policies, found %', policies; end if;
  select count(*) into anon_privs from information_schema.role_table_grants
    where table_name = 'pending_product_photos' and grantee in ('anon', 'authenticated');
  if anon_privs <> 0 then raise exception 'anon/authenticated still hold % privileges', anon_privs; end if;
  select count(*) into checks from pg_constraint
    where conrelid = 'public.pending_product_photos'::regclass and contype = 'c';
  if checks < 3 then raise exception 'expected the three CHECK constraints, found %', checks; end if;
end $$;

commit;

-- ---- VERIFY, after running (read only) -----------------------------------
--
--   select relrowsecurity from pg_class where oid = 'public.pending_product_photos'::regclass;
--   -- Expected: true
--
--   select grantee, privilege_type from information_schema.role_table_grants
--   where table_name = 'pending_product_photos' order by 1, 2;
--   -- Expected: no rows for anon or authenticated.
--
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.pending_product_photos'::regclass order by 1;
--   -- Expected: the primary key, the dealership foreign key, and the
--   -- channel / channel_ref / image_url checks.
