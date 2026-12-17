import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_OUTREACH_BODY, DEFAULT_OUTREACH_SUBJECT } from '@ars/shared';
import type { MockMailer } from '../src/adapters/mail/index.js';
import { createCampaign } from '../src/services/outreach.js';
import {
  createAdmin,
  createTestApp,
  createUser,
  type TestApp,
  type TestUser,
} from '../src/testing/harness.js';

let t: TestApp;
let admin: TestUser;
let seeker: TestUser;
let company: TestUser;
let outbox: MockMailer['outbox'];

const req = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  user?: TestUser,
  payload?: Record<string, unknown>,
) => t.app.inject({ method, url, headers: user?.headers ?? {}, ...(payload ? { payload } : {}) });

const draft = { subject: DEFAULT_OUTREACH_SUBJECT, body: DEFAULT_OUTREACH_BODY };

beforeAll(async () => {
  t = await createTestApp();
  outbox = (t.deps.mailer as MockMailer).outbox;
  admin = await createAdmin(t);
  seeker = await createUser(t, { role: 'job_seeker' });
  company = await createUser(t, { role: 'company_member' });
});
afterAll(async () => {
  await t.close();
});

describe('operator role', () => {
  it('cannot be chosen at sign-up', async () => {
    const res = await req('POST', '/api/auth/register', undefined, {
      email: 'sneaky@example.com',
      password: 'passw0rd1',
      role: 'admin',
      displayName: 'Sneaky',
    });
    expect(res.statusCode).toBe(422);
  });

  it('cannot be self-assigned through the database either', async () => {
    const attempt = t.deps.db.withContext(
      { role: 'authenticated', userId: company.user.id, email: company.email },
      (c) => c.query(`update profiles set role = 'admin' where id = $1`, [company.user.id]),
    );
    await expect(attempt).rejects.toThrow(/cannot change its own role/);
  });

  it('is the only role that reaches the back office', async () => {
    expect(admin.user.role).toBe('admin');
    expect((await req('GET', '/api/admin/outreach/contacts')).statusCode).toBe(401);
    expect((await req('GET', '/api/admin/outreach/contacts', seeker)).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/outreach/contacts', company)).statusCode).toBe(403);
    expect((await req('GET', '/api/admin/outreach/contacts', admin)).statusCode).toBe(200);
    const status = await req('GET', '/api/admin/outreach/status', admin);
    expect(status.json()).toMatchObject({ mode: 'test' });
  });
});

describe('partner outreach', () => {
  let campaignId: string;

  it('adds contacts by hand and rejects the same address twice', async () => {
    const res = await req('POST', '/api/admin/outreach/contacts', admin, {
      companyName: '株式会社テックフロー',
      contactName: '山本 さくら',
      email: 'Yamamoto@TechFlow.example',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ email: 'yamamoto@techflow.example', lastSentAt: null });
    const dup = await req('POST', '/api/admin/outreach/contacts', admin, {
      companyName: '別名',
      email: 'yamamoto@techflow.example',
    });
    expect(dup.statusCode).toBe(409);
  });

  it('imports rows pasted from Excel, with a dry run first', async () => {
    const text = [
      '会社名\t担当者名\tメール',
      '株式会社サンプル\t田中 一郎\ttanaka@sample.example',
      '株式会社テックフロー\t山本\tyamamoto@techflow.example',
      '株式会社バウンス\t\tnobody@bounce.invalid',
      '株式会社オプトアウト\t佐藤\tsato@optout.example',
      'メールなし株式会社',
    ].join('\n');
    const dry = await req('POST', '/api/admin/outreach/contacts/import', admin, {
      text,
      dryRun: true,
    });
    expect(dry.json().added).toBe(0);
    expect(dry.json().rows).toHaveLength(3);
    expect(dry.json().errors.map((e: { reason: string }) => e.reason)).toEqual([
      'exists',
      'noEmail',
    ]);
    const real = await req('POST', '/api/admin/outreach/contacts/import', admin, { text });
    expect(real.json().added).toBe(3);
    const list = await req('GET', '/api/admin/outreach/contacts', admin);
    expect(list.json()).toHaveLength(4);
  });

  it('previews and test-sends only to the operator', async () => {
    const preview = await req('POST', '/api/admin/outreach/preview', admin, draft);
    expect(preview.json().text).toContain('株式会社サンプル');
    expect(preview.json().text).toContain('/unsubscribe?token=');
    const noLink = await req('POST', '/api/admin/outreach/preview', admin, {
      subject: '件名',
      body: 'リンクなし',
    });
    expect(noLink.statusCode).toBe(422);

    const sent = await req('POST', '/api/admin/outreach/test', admin, draft);
    expect(sent.json()).toEqual({ to: admin.email });
    const mail = outbox.at(-1)!;
    expect(mail.to).toBe(admin.email);
    expect(mail.subject.startsWith('【テスト送信】')).toBe(true);
  });

  it('sends one personal mail per contact and skips anyone who opted out', async () => {
    const contacts = (await req('GET', '/api/admin/outreach/contacts', admin)).json() as {
      id: string;
      email: string;
    }[];
    const optOut = contacts.find((c) => c.email === 'sato@optout.example')!;
    const token = await t.deps.db.service((c) =>
      c.query<{ unsubscribe_token: string }>(
        `select unsubscribe_token from outreach_contacts where id = $1`,
        [optOut.id],
      ),
    );
    const unsub = await req('POST', '/api/outreach/unsubscribe', undefined, {
      token: token.rows[0]!.unsubscribe_token,
    });
    expect(unsub.statusCode).toBe(200);

    const before = outbox.length;
    const res = await req('POST', '/api/admin/outreach/campaigns', admin, {
      ...draft,
      contactIds: contacts.map((c) => c.id),
    });
    expect(res.statusCode).toBe(201);
    const campaign = res.json();
    campaignId = campaign.id;
    expect(campaign).toMatchObject({ status: 'sent', total: 4, sent: 2, failed: 1, skipped: 1 });

    const mails = outbox.slice(before);
    expect(mails.map((m) => m.to).sort()).toEqual([
      'tanaka@sample.example',
      'yamamoto@techflow.example',
    ]);
    const tanaka = mails.find((m) => m.to === 'tanaka@sample.example')!;
    expect(tanaka.text.startsWith('株式会社サンプル\n田中 一郎様\n')).toBe(true);
    expect(tanaka.text).toMatch(/\/register\?invite=[\w-]{20,}/);
    expect(tanaka.text).toContain('配信を停止できます');
    expect(tanaka.headers?.['List-Unsubscribe']).toContain('/api/outreach/unsubscribe/');
    expect(tanaka.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

    const detail = (await req('GET', `/api/admin/outreach/campaigns/${campaignId}`, admin)).json();
    const failed = detail.deliveries.find((d: { status: string }) => d.status === 'failed');
    expect(failed.email).toBe('nobody@bounce.invalid');
    expect(failed.error).toContain('550');
    const listed = (await req('GET', '/api/admin/outreach/contacts', admin)).json() as {
      email: string;
      lastFailedAt: string | null;
      lastSentAt: string | null;
    }[];
    const bounced = listed.find((x) => x.email === 'nobody@bounce.invalid')!;
    expect(bounced.lastFailedAt).not.toBeNull();
    expect(bounced.lastSentAt).toBeNull();
  });

  it('records the click and the sign-up that came from the mail', async () => {
    const detail = (await req('GET', `/api/admin/outreach/campaigns/${campaignId}`, admin)).json();
    const tanaka = detail.deliveries.find(
      (d: { email: string }) => d.email === 'tanaka@sample.example',
    );
    const row = await t.deps.db.service((c) =>
      c.query<{ invite_token: string }>(
        `select invite_token from outreach_deliveries where id = $1`,
        [tanaka.id],
      ),
    );
    const invite = row.rows[0]!.invite_token;
    expect((await req('POST', `/api/outreach/invites/${invite}/visit`)).statusCode).toBe(204);
    expect((await req('POST', '/api/outreach/invites/not-a-token/visit')).statusCode).toBe(204);

    const signup = await req('POST', '/api/auth/register', undefined, {
      email: 'hr@sample.example',
      password: 'passw0rd1',
      role: 'company_member',
      displayName: '田中 一郎',
      invite,
    });
    expect(signup.statusCode).toBe(201);

    const after = (await req('GET', `/api/admin/outreach/campaigns/${campaignId}`, admin)).json();
    expect(after).toMatchObject({ clicked: 1, registered: 1 });
    const contacts = (await req('GET', '/api/admin/outreach/contacts', admin)).json();
    const contact = contacts.find((c: { email: string }) => c.email === 'tanaka@sample.example');
    expect(contact.registeredAt).not.toBeNull();
    expect(contact.lastClickedAt).not.toBeNull();
  });

  it('honours one-click opt-out from mail clients, even after the contact is re-added', async () => {
    const contacts = (await req('GET', '/api/admin/outreach/contacts', admin)).json();
    const yamamoto = contacts.find(
      (c: { email: string }) => c.email === 'yamamoto@techflow.example',
    );
    const row = await t.deps.db.service((c) =>
      c.query<{ unsubscribe_token: string }>(
        `select unsubscribe_token from outreach_contacts where id = $1`,
        [yamamoto.id],
      ),
    );
    const oneClick = await t.app.inject({
      method: 'POST',
      url: `/api/outreach/unsubscribe/${row.rows[0]!.unsubscribe_token}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(oneClick.statusCode).toBe(200);
    expect(
      (await req('POST', '/api/outreach/unsubscribe', undefined, { token: 'x'.repeat(32) }))
        .statusCode,
    ).toBe(404);

    expect(
      (await req('DELETE', `/api/admin/outreach/contacts/${yamamoto.id}`, admin)).statusCode,
    ).toBe(204);
    const readded = await req('POST', '/api/admin/outreach/contacts', admin, {
      companyName: '株式会社テックフロー',
      email: 'yamamoto@techflow.example',
    });
    expect(readded.json().unsubscribedAt).not.toBeNull();

    const before = outbox.length;
    const again = await req('POST', '/api/admin/outreach/campaigns', admin, {
      ...draft,
      contactIds: [readded.json().id],
    });
    expect(again.json()).toMatchObject({ total: 1, sent: 0, skipped: 1 });
    expect(outbox.length).toBe(before);
  });

  it('refuses to send for real in production until SMTP is configured', async () => {
    const prodDeps = { ...t.deps, config: { ...t.deps.config, isProduction: true } };
    await expect(
      createCampaign(
        prodDeps,
        { userId: admin.user.id, email: admin.email, role: 'admin', emailVerified: true },
        {
          ...draft,
          contactIds: [admin.user.id],
        },
      ),
    ).rejects.toMatchObject({ messageKey: 'outreach.error.mailNotConfigured' });
  });
});
