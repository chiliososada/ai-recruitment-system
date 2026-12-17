-- 0014 — platform operator role + partner outreach mail.
-- The operator (東陽ソフト staff) keeps a list of business partners and mails them an invitation
-- to register as a company. Every mail is sent one by one through the company mailbox, carries a
-- personal registration link and an opt-out link, and the opt-out is honoured forever.
-- Additive only. Tables are internal: RLS on, no policies, service role only (like job_queue).

alter type user_role add value if not exists 'admin';

-- An account can never change its own role, and nobody can sign up as the operator. Promotion
-- to admin happens only over a privileged connection (operator-run SQL / migrations).
create or replace function public.guard_profile_role() returns trigger
  language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and new.role::text = 'admin' then
      raise exception 'the admin role cannot be self-assigned' using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.role is distinct from old.role then
      raise exception 'an account cannot change its own role' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger profiles_guard_role before insert or update on profiles
  for each row execute function public.guard_profile_role();

-- ---- partner contacts --------------------------------------------------------
create table outreach_contacts (
  id uuid primary key default gen_random_uuid(),
  company_name text not null check (char_length(company_name) between 1 and 160),
  contact_name text check (contact_name is null or char_length(contact_name) <= 80),
  email text not null check (char_length(email) between 3 and 254),
  note text check (note is null or char_length(note) <= 500),
  unsubscribe_token text not null unique,
  unsubscribed_at timestamptz,
  registered_user_id uuid references profiles (id) on delete set null,
  registered_at timestamptz,
  created_by uuid references profiles (id) on delete set null,
  -- clock_timestamp: rows pasted in one go keep their order
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create unique index outreach_contacts_email_key on outreach_contacts (lower(email));
create trigger outreach_contacts_set_updated_at before update on outreach_contacts
  for each row execute function set_updated_at();

-- Addresses that opted out. Kept even when the contact row is deleted, so re-adding the same
-- address later can never mail it again (特定電子メール法: honour opt-outs).
create table outreach_suppressions (
  email text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

-- ---- campaigns + per-recipient deliveries ----------------------------------
create table outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (char_length(subject) between 1 and 200),
  body text not null check (char_length(body) between 1 and 10000),
  status text not null default 'sending' check (status in ('sending', 'sent', 'canceled')),
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index outreach_campaigns_created_idx on outreach_campaigns (created_at desc);

create table outreach_deliveries (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references outreach_campaigns (id) on delete cascade,
  contact_id uuid not null references outreach_contacts (id) on delete cascade,
  invite_token text not null unique,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  error text,
  sent_at timestamptz,
  clicked_at timestamptz,
  registered_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, contact_id)
);
create index outreach_deliveries_contact_idx on outreach_deliveries (contact_id);
create trigger outreach_deliveries_set_updated_at before update on outreach_deliveries
  for each row execute function set_updated_at();

alter table outreach_contacts enable row level security;
alter table outreach_suppressions enable row level security;
alter table outreach_campaigns enable row level security;
alter table outreach_deliveries enable row level security;
-- No policies: only the API's trusted service path (after an admin role check) touches them.
revoke all on outreach_contacts, outreach_suppressions, outreach_campaigns, outreach_deliveries
  from anon, authenticated;
grant select, insert, update, delete
  on outreach_contacts, outreach_suppressions, outreach_campaigns, outreach_deliveries
  to service_role;
