import { randomBytes } from 'node:crypto';
import {
  composeOutreachMail,
  parseOutreachContactLines,
  type CreateOutreachCampaignInput,
  type CreateOutreachContactInput,
  type ImportOutreachContactsInput,
  type OutreachCampaign,
  type OutreachCampaignDetail,
  type OutreachContact,
  type OutreachDraft,
  type OutreachImportResult,
  type OutreachPreview,
  type OutreachSender,
  type OutreachStatus,
  type PreviewOutreachInput,
  type UpdateOutreachContactInput,
} from '@ars/shared';
import { MailSendError } from '../adapters/mail/index.js';
import type { DbClient } from '../db/types.js';
import type { Deps } from '../deps.js';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import type { Principal } from '../http/context.js';
import { pgArrayLiteral, toIso } from '../util.js';

/**
 * Partner outreach (operator back office). Every route that reaches these functions has already
 * passed `requireRole(req, 'admin')`; the tables have RLS on and no policies, so all access runs
 * on the trusted service path.
 */

export const OUTREACH_JOB = 'outreach_send';
/** Total send attempts for transient SMTP failures before a delivery is marked failed. */
const MAX_SEND_ATTEMPTS = 3;
const MAX_CONTACTS = 2000;
const SAMPLE = { companyName: '株式会社サンプル', contactName: '山田 太郎' };

const token = (): string => randomBytes(24).toString('base64url');
const isUniqueViolation = (err: unknown): boolean => (err as { code?: string })?.code === '23505';
const isoOrNull = (v: unknown): string | null => (v ? toIso(v) : null);

function sender(deps: Deps): OutreachSender {
  return {
    companyName: deps.config.MAIL_SENDER_COMPANY,
    address: deps.config.MAIL_SENDER_ADDRESS,
    tel: deps.config.MAIL_SENDER_TEL,
    email: deps.mailer.contactAddress,
  };
}

const inviteUrl = (deps: Deps, inviteToken: string): string =>
  `${deps.config.publicWebUrl}/register?invite=${encodeURIComponent(inviteToken)}`;
const unsubscribePageUrl = (deps: Deps, unsubscribeToken: string): string =>
  `${deps.config.publicWebUrl}/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
const oneClickUnsubscribeUrl = (deps: Deps, unsubscribeToken: string): string =>
  `${deps.config.publicWebUrl}/api/outreach/unsubscribe/${encodeURIComponent(unsubscribeToken)}`;

/** Real mail is only allowed in production once SMTP is configured. */
function assertCanSend(deps: Deps): void {
  if (deps.config.isProduction && deps.mailer.name !== 'smtp') {
    throw badRequest('Mail sending is not configured', 'outreach.error.mailNotConfigured');
  }
}

export function getOutreachStatus(deps: Deps): OutreachStatus {
  return {
    mode: deps.mailer.name === 'smtp' ? 'smtp' : deps.config.isProduction ? 'off' : 'test',
    from: deps.config.MAIL_FROM,
    intervalSeconds: deps.config.MAIL_SEND_INTERVAL_SECONDS,
  };
}

// ---------------------------------------------------------------- contacts

interface ContactRow {
  id: string;
  company_name: string;
  contact_name: string | null;
  email: string;
  note: string | null;
  created_at: unknown;
  unsubscribed_at: unknown;
  registered_at: unknown;
  last_sent_at: unknown;
  last_clicked_at: unknown;
  last_failed_at: unknown;
}

const CONTACT_SELECT = `
  select c.id, c.company_name, c.contact_name, c.email, c.note, c.created_at,
         coalesce(c.unsubscribed_at, s.created_at) as unsubscribed_at,
         c.registered_at,
         max(d.sent_at) as last_sent_at,
         max(d.clicked_at) as last_clicked_at,
         max(d.updated_at) filter (where d.status = 'failed') as last_failed_at
  from outreach_contacts c
  left join outreach_suppressions s on s.email = lower(c.email)
  left join outreach_deliveries d on d.contact_id = c.id`;

function mapContact(r: ContactRow): OutreachContact {
  return {
    id: r.id,
    companyName: r.company_name,
    contactName: r.contact_name,
    email: r.email,
    note: r.note,
    createdAt: toIso(r.created_at),
    unsubscribedAt: isoOrNull(r.unsubscribed_at),
    registeredAt: isoOrNull(r.registered_at),
    lastSentAt: isoOrNull(r.last_sent_at),
    lastClickedAt: isoOrNull(r.last_clicked_at),
    lastFailedAt: isoOrNull(r.last_failed_at),
  };
}

async function loadContact(c: DbClient, id: string): Promise<OutreachContact> {
  const res = await c.query<ContactRow>(
    `${CONTACT_SELECT} where c.id = $1 group by c.id, s.created_at`,
    [id],
  );
  if (!res.rows[0]) throw notFound('Contact not found', 'outreach.error.contactNotFound');
  return mapContact(res.rows[0]);
}

export async function listContacts(deps: Deps): Promise<OutreachContact[]> {
  const res = await deps.db.service((c) =>
    c.query<ContactRow>(
      `${CONTACT_SELECT} group by c.id, s.created_at order by c.created_at, c.company_name`,
    ),
  );
  return res.rows.map(mapContact);
}

async function contactCount(c: DbClient): Promise<number> {
  const res = await c.query<{ n: number }>(`select count(*)::int as n from outreach_contacts`);
  return Number(res.rows[0]?.n ?? 0);
}

export async function createContact(
  deps: Deps,
  principal: Principal,
  input: CreateOutreachContactInput,
): Promise<OutreachContact> {
  try {
    return await deps.db.service(async (c) => {
      if ((await contactCount(c)) >= MAX_CONTACTS) {
        throw badRequest('Too many contacts', 'outreach.error.contactLimit');
      }
      const res = await c.query<{ id: string }>(
        `insert into outreach_contacts
           (company_name, contact_name, email, note, unsubscribe_token, created_by)
         values ($1, $2, lower($3), $4, $5, $6)
         returning id`,
        [
          input.companyName,
          input.contactName ?? null,
          input.email,
          input.note ?? null,
          token(),
          principal.userId,
        ],
      );
      return loadContact(c, res.rows[0]!.id);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Contact exists', 'outreach.error.contactExists');
    throw err;
  }
}

export async function updateContact(
  deps: Deps,
  id: string,
  input: UpdateOutreachContactInput,
): Promise<OutreachContact> {
  try {
    return await deps.db.service(async (c) => {
      const res = await c.query(
        `update outreach_contacts set
           company_name = coalesce($2, company_name),
           contact_name = case when $3::boolean then $4 else contact_name end,
           email = coalesce(lower($5), email),
           note = case when $6::boolean then $7 else note end
         where id = $1`,
        [
          id,
          input.companyName ?? null,
          'contactName' in input,
          input.contactName ?? null,
          input.email ?? null,
          'note' in input,
          input.note ?? null,
        ],
      );
      if (res.rowCount === 0) throw notFound('Contact not found', 'outreach.error.contactNotFound');
      return loadContact(c, id);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Contact exists', 'outreach.error.contactExists');
    throw err;
  }
}

export async function deleteContact(deps: Deps, id: string): Promise<void> {
  const res = await deps.db.service((c) =>
    c.query(`delete from outreach_contacts where id = $1`, [id]),
  );
  if (res.rowCount === 0) throw notFound('Contact not found', 'outreach.error.contactNotFound');
}

/** Paste import (Excel rows or comma-separated). `dryRun` only reports what would be added. */
export async function importContacts(
  deps: Deps,
  principal: Principal,
  input: ImportOutreachContactsInput,
): Promise<OutreachImportResult> {
  const parsed = parseOutreachContactLines(input.text);
  return deps.db.service(async (c) => {
    const emails = parsed.rows.map((r) => r.email);
    const existing = emails.length
      ? await c.query<{ email: string }>(
          `select lower(email) as email from outreach_contacts where lower(email) = any($1::text[])`,
          [pgArrayLiteral(emails)],
        )
      : { rows: [] as { email: string }[] };
    const taken = new Set(existing.rows.map((r) => r.email));
    const errors = [...parsed.errors];
    const rows = parsed.rows.filter((r) => {
      if (!taken.has(r.email)) return true;
      errors.push({ line: r.line, text: `${r.companyName} ${r.email}`, reason: 'exists' });
      return false;
    });
    errors.sort((a, b) => a.line - b.line);
    if (input.dryRun || rows.length === 0) return { added: 0, rows, errors };

    if ((await contactCount(c)) + rows.length > MAX_CONTACTS) {
      throw badRequest('Too many contacts', 'outreach.error.contactLimit');
    }
    for (const r of rows) {
      await c.query(
        `insert into outreach_contacts
           (company_name, contact_name, email, unsubscribe_token, created_by)
         values ($1, $2, $3, $4, $5)
         on conflict do nothing`,
        [r.companyName, r.contactName, r.email, token(), principal.userId],
      );
    }
    return { added: rows.length, rows, errors };
  });
}

// ---------------------------------------------------------------- preview + test mail

export async function previewMail(
  deps: Deps,
  input: PreviewOutreachInput,
): Promise<OutreachPreview> {
  let vars = { ...SAMPLE, email: 'info@example.co.jp' } as {
    companyName: string;
    contactName: string | null;
    email: string;
  };
  if (input.contactId) {
    const contact = await deps.db.service((c) => loadContact(c, input.contactId!));
    vars = {
      companyName: contact.companyName,
      contactName: contact.contactName,
      email: contact.email,
    };
  }
  const mail = composeOutreachMail(
    input,
    { ...vars, link: inviteUrl(deps, 'xxxxxxxx') },
    sender(deps),
    unsubscribePageUrl(deps, 'xxxxxxxx'),
  );
  return { to: vars.email, ...mail };
}

/** Send the draft to the operator's own login address only (never an arbitrary recipient). */
export async function sendTestMail(
  deps: Deps,
  principal: Principal,
  draft: OutreachDraft,
): Promise<{ to: string }> {
  assertCanSend(deps);
  const mail = composeOutreachMail(
    draft,
    { ...SAMPLE, link: inviteUrl(deps, 'test') },
    sender(deps),
    unsubscribePageUrl(deps, 'test'),
  );
  try {
    await deps.mailer.send({
      to: principal.email,
      subject: `【テスト送信】${mail.subject}`,
      text: mail.text,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.log.warn({ err: message }, 'outreach test mail failed');
    // The SMTP server's own words help the operator fix the settings.
    throw new AppError('BAD_REQUEST', message, 'outreach.error.testFailed', [
      { path: 'smtp', message: message.slice(0, 300) },
    ]);
  }
  return { to: principal.email };
}

// ---------------------------------------------------------------- campaigns

interface CampaignRow {
  id: string;
  subject: string;
  body: string;
  status: OutreachCampaign['status'];
  created_at: unknown;
  finished_at: unknown;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  clicked: number;
  registered: number;
}

const CAMPAIGN_SELECT = `
  select k.id, k.subject, k.body, k.status, k.created_at, k.finished_at,
         count(d.id)::int as total,
         count(d.id) filter (where d.status = 'sent')::int as sent,
         count(d.id) filter (where d.status = 'failed')::int as failed,
         count(d.id) filter (where d.status = 'skipped')::int as skipped,
         count(d.clicked_at)::int as clicked,
         count(d.registered_at)::int as registered
  from outreach_campaigns k
  left join outreach_deliveries d on d.campaign_id = k.id`;

function mapCampaign(r: CampaignRow): OutreachCampaign {
  return {
    id: r.id,
    subject: r.subject,
    body: r.body,
    status: r.status,
    createdAt: toIso(r.created_at),
    finishedAt: isoOrNull(r.finished_at),
    total: Number(r.total),
    sent: Number(r.sent),
    failed: Number(r.failed),
    skipped: Number(r.skipped),
    clicked: Number(r.clicked),
    registered: Number(r.registered),
  };
}

export async function listCampaigns(deps: Deps): Promise<OutreachCampaign[]> {
  const res = await deps.db.service((c) =>
    c.query<CampaignRow>(`${CAMPAIGN_SELECT} group by k.id order by k.created_at desc limit 100`),
  );
  return res.rows.map(mapCampaign);
}

export async function getCampaign(deps: Deps, id: string): Promise<OutreachCampaignDetail> {
  return deps.db.service(async (c) => {
    const head = await c.query<CampaignRow>(`${CAMPAIGN_SELECT} where k.id = $1 group by k.id`, [
      id,
    ]);
    if (!head.rows[0]) throw notFound('Campaign not found', 'outreach.error.campaignNotFound');
    const rows = await c.query<{
      id: string;
      contact_id: string;
      company_name: string;
      contact_name: string | null;
      email: string;
      status: OutreachCampaignDetail['deliveries'][number]['status'];
      error: string | null;
      sent_at: unknown;
      clicked_at: unknown;
      registered_at: unknown;
    }>(
      `select d.id, d.contact_id, c.company_name, c.contact_name, c.email, d.status, d.error,
              d.sent_at, d.clicked_at, d.registered_at
       from outreach_deliveries d
       join outreach_contacts c on c.id = d.contact_id
       where d.campaign_id = $1
       order by d.created_at, c.company_name`,
      [id],
    );
    return {
      ...mapCampaign(head.rows[0]),
      deliveries: rows.rows.map((r) => ({
        id: r.id,
        contactId: r.contact_id,
        companyName: r.company_name,
        contactName: r.contact_name,
        email: r.email,
        status: r.status,
        error: r.error,
        sentAt: isoOrNull(r.sent_at),
        clickedAt: isoOrNull(r.clicked_at),
        registeredAt: isoOrNull(r.registered_at),
      })),
    };
  });
}

/**
 * Create a campaign and queue one mail per recipient, spaced `MAIL_SEND_INTERVAL_SECONDS`
 * apart. Opted-out addresses are recorded as skipped and never mailed.
 */
export async function createCampaign(
  deps: Deps,
  principal: Principal,
  input: CreateOutreachCampaignInput,
): Promise<OutreachCampaignDetail> {
  assertCanSend(deps);
  const contactIds = Array.from(new Set(input.contactIds));
  const { campaignId, queued } = await deps.db.service(async (c) => {
    const contacts = await c.query<{ id: string; opted_out: boolean }>(
      `select c.id, (c.unsubscribed_at is not null or s.email is not null) as opted_out
       from outreach_contacts c
       left join outreach_suppressions s on s.email = lower(c.email)
       where c.id = any($1::uuid[])
       order by c.created_at, c.company_name`,
      [pgArrayLiteral(contactIds)],
    );
    if (contacts.rows.length === 0) {
      throw badRequest('No recipients', 'outreach.error.noRecipients');
    }
    const campaign = await c.query<{ id: string }>(
      `insert into outreach_campaigns (subject, body, created_by) values ($1, $2, $3) returning id`,
      [input.subject, input.body, principal.userId],
    );
    const id = campaign.rows[0]!.id;
    const queuedIds: string[] = [];
    for (const contact of contacts.rows) {
      const res = await c.query<{ id: string }>(
        `insert into outreach_deliveries (campaign_id, contact_id, invite_token, status, error)
         values ($1, $2, $3, $4, $5)
         returning id`,
        [
          id,
          contact.id,
          token(),
          contact.opted_out ? 'skipped' : 'queued',
          contact.opted_out ? 'unsubscribed' : null,
        ],
      );
      if (!contact.opted_out) queuedIds.push(res.rows[0]!.id);
    }
    return { campaignId: id, queued: queuedIds };
  });

  const spacingMs = deps.jobs.inline ? 0 : deps.config.MAIL_SEND_INTERVAL_SECONDS * 1000;
  for (const [i, deliveryId] of queued.entries()) {
    await deps.jobs.enqueue(
      OUTREACH_JOB,
      { deliveryId },
      { idempotencyKey: `outreach:${deliveryId}`, runAfterMs: i * spacingMs, maxAttempts: 6 },
    );
  }
  await finishCampaignIfDone(deps, campaignId);
  if (deps.jobs.inline) await deps.jobs.drainInline();
  return getCampaign(deps, campaignId);
}

/** Stop a campaign: every mail not yet sent is skipped. */
export async function cancelCampaign(deps: Deps, id: string): Promise<OutreachCampaignDetail> {
  await deps.db.service(async (c) => {
    const res = await c.query(
      `update outreach_campaigns set status = 'canceled', finished_at = coalesce(finished_at, now())
       where id = $1 and status = 'sending'`,
      [id],
    );
    if (res.rowCount === 0) {
      const exists = await c.query(`select 1 from outreach_campaigns where id = $1`, [id]);
      if (!exists.rows[0]) throw notFound('Campaign not found', 'outreach.error.campaignNotFound');
      return;
    }
    await c.query(
      `update outreach_deliveries set status = 'skipped', error = 'canceled'
       where campaign_id = $1 and status = 'queued'`,
      [id],
    );
  });
  return getCampaign(deps, id);
}

async function finishCampaignIfDone(deps: Deps, campaignId: string): Promise<void> {
  await deps.db.service((c) =>
    c.query(
      `update outreach_campaigns set status = 'sent', finished_at = now()
       where id = $1 and status = 'sending'
         and not exists (select 1 from outreach_deliveries
                         where campaign_id = $1 and status = 'queued')`,
      [campaignId],
    ),
  );
}

/** Job handler: send one queued mail. Transient failures are retried by the queue. */
export async function sendDelivery(deps: Deps, deliveryId: string): Promise<void> {
  const res = await deps.db.service((c) =>
    c.query<{
      status: string;
      attempts: number;
      invite_token: string;
      campaign_id: string;
      subject: string;
      body: string;
      company_name: string;
      contact_name: string | null;
      email: string;
      unsubscribe_token: string;
      opted_out: boolean;
    }>(
      `select d.status, d.attempts, d.invite_token, d.campaign_id, k.subject, k.body,
              c.company_name, c.contact_name, c.email, c.unsubscribe_token,
              (c.unsubscribed_at is not null or s.email is not null) as opted_out
       from outreach_deliveries d
       join outreach_campaigns k on k.id = d.campaign_id
       join outreach_contacts c on c.id = d.contact_id
       left join outreach_suppressions s on s.email = lower(c.email)
       where d.id = $1`,
      [deliveryId],
    ),
  );
  const row = res.rows[0];
  if (!row || row.status !== 'queued') return; // deleted contact, canceled, or already handled

  // A mail that actually went out is always recorded as sent (even if the campaign was stopped
  // meanwhile); every other transition only applies while the delivery is still queued.
  const update = async (status: string, error: string | null, attempts = row.attempts) => {
    const res = await deps.db.service((c) =>
      c.query(
        `update outreach_deliveries
         set status = $2, error = $3, attempts = $4,
             sent_at = case when $2 = 'sent' then now() else sent_at end
         where id = $1 and (status = 'queued' or $2 = 'sent')`,
        [deliveryId, status, error, attempts],
      ),
    );
    return (res.rowCount ?? 0) > 0;
  };

  if (row.opted_out) {
    await update('skipped', 'unsubscribed');
    await finishCampaignIfDone(deps, row.campaign_id);
    return;
  }

  const mail = composeOutreachMail(
    { subject: row.subject, body: row.body },
    {
      companyName: row.company_name,
      contactName: row.contact_name,
      link: inviteUrl(deps, row.invite_token),
    },
    sender(deps),
    unsubscribePageUrl(deps, row.unsubscribe_token),
  );
  const attempts = row.attempts + 1;
  try {
    await deps.mailer.send({
      to: row.email,
      subject: mail.subject,
      text: mail.text,
      headers: {
        'List-Unsubscribe': `<${oneClickUnsubscribeUrl(deps, row.unsubscribe_token)}>, <mailto:${deps.mailer.contactAddress}?subject=unsubscribe>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    const permanent = err instanceof MailSendError && err.permanent;
    deps.log.warn({ deliveryId, attempts, permanent, err: message }, 'outreach mail failed');
    if (permanent || attempts >= MAX_SEND_ATTEMPTS) {
      await update('failed', message, attempts);
      await finishCampaignIfDone(deps, row.campaign_id);
      return;
    }
    // Still queued → let the job queue retry with backoff; stopped meanwhile → nothing to do.
    if (await update('queued', message, attempts)) throw err;
    return;
  }
  await update('sent', null, attempts);
  deps.metrics.increment('outreach_mail_sent_total');
  await finishCampaignIfDone(deps, row.campaign_id);
}

// ---------------------------------------------------------------- public endpoints

/** The registration page was opened from a mail link (counted once). Unknown tokens are ignored. */
export async function recordInviteVisit(deps: Deps, inviteToken: string): Promise<void> {
  await deps.db.service((c) =>
    c.query(
      `update outreach_deliveries set clicked_at = now()
       where invite_token = $1 and clicked_at is null`,
      [inviteToken],
    ),
  );
}

/** Opt out: mark the contact, remember the address forever, and drop any mail still queued. */
export async function unsubscribe(deps: Deps, unsubscribeToken: string): Promise<void> {
  await deps.db.service(async (c) => {
    const res = await c.query<{ id: string; email: string }>(
      `update outreach_contacts set unsubscribed_at = coalesce(unsubscribed_at, now())
       where unsubscribe_token = $1
       returning id, email`,
      [unsubscribeToken],
    );
    const contact = res.rows[0];
    if (!contact) throw notFound('Unknown link', 'outreach.error.unsubscribeInvalid');
    await c.query(
      `insert into outreach_suppressions (email) values (lower($1)) on conflict do nothing`,
      [contact.email],
    );
    await c.query(
      `update outreach_deliveries set status = 'skipped', error = 'unsubscribed'
       where contact_id = $1 and status = 'queued'`,
      [contact.id],
    );
  });
}

/**
 * Called after a successful sign-up (best effort — never blocks registration): credit the
 * invitation the person came from, or a listed contact with the same address.
 */
export async function recordOutreachSignup(
  deps: Deps,
  signup: { userId: string; email: string; invite?: string },
): Promise<void> {
  await deps.db.service(async (c) => {
    let contactId: string | null = null;
    if (signup.invite) {
      const res = await c.query<{ contact_id: string }>(
        `update outreach_deliveries
         set registered_at = coalesce(registered_at, now()),
             clicked_at = coalesce(clicked_at, now())
         where invite_token = $1
         returning contact_id`,
        [signup.invite],
      );
      contactId = res.rows[0]?.contact_id ?? null;
    }
    await c.query(
      `update outreach_contacts
       set registered_at = now(), registered_user_id = $1
       where registered_at is null and (id = $2 or lower(email) = lower($3))`,
      [signup.userId, contactId, signup.email],
    );
  });
}
