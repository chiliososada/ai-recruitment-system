import { describe, expect, it } from 'vitest';
import { RegisterSchema } from './schemas/auth.js';
import {
  composeOutreachMail,
  CreateOutreachCampaignSchema,
  DEFAULT_OUTREACH_BODY,
  DEFAULT_OUTREACH_SUBJECT,
  parseOutreachContactLines,
  renderOutreachText,
} from './schemas/outreach.js';

const sender = {
  companyName: '東陽ソフト株式会社',
  address: '〒105-0004 東京都港区新橋5-35-10',
  tel: '03-0000-0000',
  email: 'recruit@example.co.jp',
};

describe('parseOutreachContactLines', () => {
  it('reads Excel rows (tabs), skips a header and accepts the address in any column', () => {
    const text = [
      '会社名\t担当者名\tメールアドレス',
      '株式会社テックフロー\t山本 さくら\tYamamoto@Example.co.jp',
      'tanaka@sample.jp\t株式会社サンプル',
      '',
    ].join('\n');
    const { rows, errors } = parseOutreachContactLines(text);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        line: 2,
        companyName: '株式会社テックフロー',
        contactName: '山本 さくら',
        email: 'yamamoto@example.co.jp',
      },
      { line: 3, companyName: '株式会社サンプル', contactName: null, email: 'tanaka@sample.jp' },
    ]);
  });

  it('accepts comma-separated text and reports bad lines with the reason', () => {
    const text = [
      '株式会社A, 佐藤, a@a.jp',
      '株式会社B、b-at-b.jp',
      'c@@c',
      ', 鈴木, d@d.jp',
      '株式会社E, e@e.jp',
      '株式会社E2, E@E.JP',
    ].join('\n');
    const { rows, errors } = parseOutreachContactLines(text);
    expect(rows.map((r) => r.email)).toEqual(['a@a.jp', 'e@e.jp']);
    expect(errors.map((e) => [e.line, e.reason])).toEqual([
      [2, 'noEmail'],
      [3, 'invalidEmail'],
      [4, 'noCompany'],
      [6, 'duplicate'],
    ]);
  });
});

describe('outreach mail rendering', () => {
  it('fills the placeholders and appends the sender details and opt-out link', () => {
    const mail = composeOutreachMail(
      { subject: DEFAULT_OUTREACH_SUBJECT, body: DEFAULT_OUTREACH_BODY },
      { companyName: '株式会社テックフロー', contactName: '山本 さくら', link: 'https://x/r/abc' },
      sender,
      'https://x/unsubscribe?token=t',
    );
    expect(mail.text.startsWith('株式会社テックフロー\n山本 さくら様\n')).toBe(true);
    expect(mail.text).toContain('https://x/r/abc');
    expect(mail.text).toContain('東陽ソフト株式会社\n〒105-0004');
    expect(mail.text).toContain('配信を停止できます。\nhttps://x/unsubscribe?token=t');
    expect(mail.text).not.toContain('{{');
  });

  it('writes 「ご担当者様」 when the person is unknown and keeps the subject on one line', () => {
    expect(renderOutreachText('{{担当者名}}様', { companyName: 'A', link: 'L' })).toBe(
      'ご担当者様',
    );
    const mail = composeOutreachMail(
      { subject: '{{会社名}}\n様へ', body: '{{登録URL}}' },
      { companyName: 'A社', link: 'L' },
      sender,
      'U',
    );
    expect(mail.subject).toBe('A社 様へ');
  });

  it('requires the registration link in the body', () => {
    const base = { subject: '件名', contactIds: ['3f0e6d1c-5a5e-4c8e-9a1b-2b2c3d4e5f60'] };
    expect(CreateOutreachCampaignSchema.safeParse({ ...base, body: '本文だけ' }).success).toBe(
      false,
    );
    expect(
      CreateOutreachCampaignSchema.safeParse({ ...base, body: '本文 {{登録URL}}' }).success,
    ).toBe(true);
  });
});

describe('sign-up roles', () => {
  it('never lets someone register as the platform operator', () => {
    const base = { email: 'a@b.jp', password: 'passw0rd1', displayName: 'A' };
    expect(RegisterSchema.safeParse({ ...base, role: 'admin' }).success).toBe(false);
    expect(RegisterSchema.safeParse({ ...base, role: 'company_member' }).success).toBe(true);
  });
});
