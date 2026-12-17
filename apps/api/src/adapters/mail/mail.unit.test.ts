import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { bareAddress, classifySmtpError, createMailer, MockMailer } from './index.js';

describe('mail settings', () => {
  it('treats empty values passed through docker compose as "not set"', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      MAIL_PROVIDER: '',
      SMTP_HOST: '',
      SMTP_PORT: '',
      SMTP_SECURE: '',
      SMTP_PASS: '',
      MAIL_FROM: '',
      MAIL_REPLY_TO: '',
      MAIL_SEND_INTERVAL_SECONDS: '',
      PUBLIC_WEB_URL: '',
      WEB_ORIGIN: 'https://recruit.example.jp/,https://www.recruit.example.jp',
    });
    expect(config.MAIL_PROVIDER).toBe('mock');
    expect(config.SMTP_PORT).toBe(465);
    expect(config.SMTP_SECURE).toBeUndefined();
    expect(config.MAIL_FROM).toContain('<recruit@toyousoft.co.jp>');
    expect(config.MAIL_SEND_INTERVAL_SECONDS).toBe(20);
    expect(config.publicWebUrl).toBe('https://recruit.example.jp');
    expect(createMailer(config)).toBeInstanceOf(MockMailer);
  });

  it('refuses to start SMTP mode without credentials', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', MAIL_PROVIDER: 'smtp', SMTP_HOST: 'h' })).toThrow(
      /SMTP_HOST, SMTP_USER and SMTP_PASS/,
    );
  });

  it('builds the SMTP mailer and shows replies going to the reply-to address', () => {
    const mailer = createMailer(
      loadConfig({
        NODE_ENV: 'test',
        MAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.example.jp',
        SMTP_USER: 'u@example.jp',
        SMTP_PASS: 'not-a-real-password',
        MAIL_REPLY_TO: 'Sales <sales@example.jp>',
      }),
    );
    expect(mailer.name).toBe('smtp');
    expect(mailer.contactAddress).toBe('sales@example.jp');
  });
});

describe('SMTP error handling', () => {
  it('does not retry rejected recipients or bad credentials, but retries network trouble', () => {
    expect(classifySmtpError({ message: '550 no such user', responseCode: 550 }).permanent).toBe(
      true,
    );
    expect(classifySmtpError({ message: 'Invalid login', code: 'EAUTH' }).permanent).toBe(true);
    expect(classifySmtpError({ message: '421 try later', responseCode: 421 }).permanent).toBe(
      false,
    );
    expect(classifySmtpError({ message: 'timeout', code: 'ETIMEDOUT' }).permanent).toBe(false);
  });

  it('extracts the bare address from a display name', () => {
    expect(bareAddress('東陽ソフト株式会社 <recruit@toyousoft.co.jp>')).toBe(
      'recruit@toyousoft.co.jp',
    );
    expect(bareAddress('plain@example.jp')).toBe('plain@example.jp');
  });
});
