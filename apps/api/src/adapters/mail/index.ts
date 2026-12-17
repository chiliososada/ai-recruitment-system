import nodemailer, { type Transporter } from 'nodemailer';
import type { Logger } from 'pino';
import type { AppConfig } from '../../config.js';

export interface OutgoingMail {
  to: string;
  subject: string;
  /** Plain-text body (UTF-8). */
  text: string;
  headers?: Record<string, string>;
}

/**
 * A failed send. `permanent` errors (rejected recipient, bad credentials) are not retried;
 * everything else (network, 4xx greylisting) may succeed on a later attempt.
 */
export class MailSendError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'MailSendError';
  }
}

export interface Mailer {
  readonly name: 'mock' | 'smtp';
  /** Address recipients reply to (shown in the mail footer), e.g. recruit@toyousoft.co.jp. */
  readonly contactAddress: string;
  send(mail: OutgoingMail): Promise<{ messageId: string | null }>;
}

/** `Name <addr@host>` → `addr@host`. */
export function bareAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1]! : from).trim();
}

/**
 * Local/test mailer: records mail in memory and logs it, never touches the network. Addresses
 * on the reserved `.invalid` TLD are rejected like a real server would, so the failure path can
 * be exercised deterministically.
 */
export class MockMailer implements Mailer {
  readonly name = 'mock' as const;
  readonly outbox: OutgoingMail[] = [];
  readonly contactAddress: string;

  constructor(
    from: string,
    private readonly log?: Logger,
  ) {
    this.contactAddress = bareAddress(from);
  }

  async send(mail: OutgoingMail): Promise<{ messageId: string | null }> {
    if (/\.invalid$/i.test(mail.to.trim())) {
      throw new MailSendError('550 5.1.1 Recipient address rejected (mock)', true);
    }
    this.outbox.push(mail);
    if (this.outbox.length > 200) this.outbox.shift();
    this.log?.info({ to: mail.to, subject: mail.subject }, 'mail (mock, not sent)');
    return { messageId: null };
  }
}

/** Sends through an authenticated SMTP submission server (お名前.com メール in production). */
export class SmtpMailer implements Mailer {
  readonly name = 'smtp' as const;
  readonly contactAddress: string;
  private readonly transport: Transporter;

  constructor(private readonly config: AppConfig) {
    this.contactAddress = bareAddress(config.MAIL_REPLY_TO ?? config.MAIL_FROM);
    const secure =
      config.SMTP_SECURE !== undefined ? config.SMTP_SECURE === 'true' : config.SMTP_PORT === 465;
    this.transport = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure,
      requireTLS: !secure,
      auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000,
    });
  }

  async send(mail: OutgoingMail): Promise<{ messageId: string | null }> {
    try {
      const info = await this.transport.sendMail({
        from: this.config.MAIL_FROM,
        to: mail.to,
        ...(this.config.MAIL_REPLY_TO ? { replyTo: this.config.MAIL_REPLY_TO } : {}),
        subject: mail.subject,
        text: mail.text,
        headers: mail.headers,
      });
      return { messageId: typeof info.messageId === 'string' ? info.messageId : null };
    } catch (err) {
      throw classifySmtpError(err);
    }
  }
}

export function classifySmtpError(err: unknown): MailSendError {
  const e = err as { message?: string; code?: string; responseCode?: number };
  const message = String(e?.message ?? err).slice(0, 300);
  const permanent =
    (typeof e?.responseCode === 'number' && e.responseCode >= 500) ||
    e?.code === 'EAUTH' ||
    e?.code === 'EENVELOPE';
  return new MailSendError(message, permanent);
}

export function createMailer(config: AppConfig, log?: Logger): Mailer {
  return config.MAIL_PROVIDER === 'smtp'
    ? new SmtpMailer(config)
    : new MockMailer(config.MAIL_REPLY_TO ?? config.MAIL_FROM, log);
}
