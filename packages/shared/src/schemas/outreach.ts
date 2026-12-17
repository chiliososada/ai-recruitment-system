import { z } from 'zod';
import { emailSchema } from './auth.js';
import { boundedText, optionalText } from './common.js';

/**
 * Partner outreach mail (operator back office): invite business partners to register as
 * companies. Each mail is sent individually, carries a personal registration link and an
 * unsubscribe link, and ends with the sender details required by 特定電子メール法.
 */

/** Placeholders the operator can use in the subject and body. */
export const OUTREACH_PLACEHOLDERS = {
  company: '{{会社名}}',
  person: '{{担当者名}}',
  link: '{{登録URL}}',
} as const;

export const DEFAULT_OUTREACH_SUBJECT =
  '【東陽ソフト】エンジニア採用サービス「AI Recruitment」のご案内';

export const DEFAULT_OUTREACH_BODY = [
  '{{会社名}}',
  '{{担当者名}}様',
  '',
  'いつもお世話になっております。東陽ソフト株式会社です。',
  '',
  'このたび当社では、エンジニアと企業を直接つなぐ採用サービス「AI Recruitment」を始めました。',
  '求人を登録すると、スキルや経験が合うエンジニアがマッチ度の高い順に表示され、そのままメッセージのやり取りや面接の日程調整ができます。企業の登録は無料です。',
  '',
  '日頃お取引のある皆さまに、いち早くご案内しております。',
  'よろしければ、下記のページから企業登録をお願いいたします（数分で終わります）。',
  '',
  '▼企業登録はこちら',
  '{{登録URL}}',
  '',
  'ご不明な点がありましたら、このメールにそのままご返信ください。',
  '今後ともよろしくお願いいたします。',
].join('\n');

export const OUTREACH_DELIVERY_STATUSES = ['queued', 'sent', 'failed', 'skipped'] as const;
export const OutreachDeliveryStatusSchema = z.enum(OUTREACH_DELIVERY_STATUSES);
export type OutreachDeliveryStatus = z.infer<typeof OutreachDeliveryStatusSchema>;

export const OUTREACH_CAMPAIGN_STATUSES = ['sending', 'sent', 'canceled'] as const;
export const OutreachCampaignStatusSchema = z.enum(OUTREACH_CAMPAIGN_STATUSES);

// ---------------------------------------------------------------- contacts

export const OutreachContactSchema = z.object({
  id: z.string().uuid(),
  companyName: z.string(),
  contactName: z.string().nullable(),
  email: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
  unsubscribedAt: z.string().nullable(),
  registeredAt: z.string().nullable(),
  lastSentAt: z.string().nullable(),
  lastClickedAt: z.string().nullable(),
  /** Last time a mail to this address could not be delivered. */
  lastFailedAt: z.string().nullable(),
});
export type OutreachContact = z.infer<typeof OutreachContactSchema>;

export const CreateOutreachContactSchema = z.object({
  companyName: boundedText(1, 160),
  contactName: optionalText(80),
  email: emailSchema,
  note: optionalText(500),
});
export type CreateOutreachContactInput = z.infer<typeof CreateOutreachContactSchema>;

export const UpdateOutreachContactSchema = CreateOutreachContactSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  { message: 'common.noChanges' },
);
export type UpdateOutreachContactInput = z.infer<typeof UpdateOutreachContactSchema>;

/** Bulk import: rows pasted from Excel (tab-separated) or comma-separated text. */
export const ImportOutreachContactsSchema = z.object({
  text: z.string().max(100_000),
  dryRun: z.boolean().default(false),
});
export type ImportOutreachContactsInput = z.infer<typeof ImportOutreachContactsSchema>;

export const OUTREACH_IMPORT_ERRORS = [
  'noEmail',
  'invalidEmail',
  'noCompany',
  'duplicate',
  'exists',
] as const;
export type OutreachImportError = (typeof OUTREACH_IMPORT_ERRORS)[number];

export const OutreachImportRowSchema = z.object({
  line: z.number().int(),
  companyName: z.string(),
  contactName: z.string().nullable(),
  email: z.string(),
});
export type OutreachImportRow = z.infer<typeof OutreachImportRowSchema>;

export const OutreachImportResultSchema = z.object({
  added: z.number().int(),
  rows: z.array(OutreachImportRowSchema),
  errors: z.array(
    z.object({ line: z.number().int(), text: z.string(), reason: z.enum(OUTREACH_IMPORT_ERRORS) }),
  ),
});
export type OutreachImportResult = z.infer<typeof OutreachImportResultSchema>;

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_IMPORT_LINES = 500;

/**
 * Parse pasted contact rows. Each line holds 会社名, 担当者名 (optional) and メールアドレス in any
 * order — the cell that looks like an address is the address, the first other cell is the
 * company and the second the person. Cells are split by tab (Excel copy), else by comma.
 * A first line without an address (a header such as 会社名 / メール) is ignored.
 */
export function parseOutreachContactLines(text: string): {
  rows: OutreachImportRow[];
  errors: { line: number; text: string; reason: OutreachImportError }[];
} {
  const rows: OutreachImportRow[] = [];
  const errors: { line: number; text: string; reason: OutreachImportError }[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/).slice(0, MAX_IMPORT_LINES);
  let firstContentLine = true;
  lines.forEach((raw, index) => {
    const lineText = raw.trim();
    if (!lineText) return;
    const line = index + 1;
    const isFirst = firstContentLine;
    firstContentLine = false;
    const cells = (raw.includes('\t') ? raw.split('\t') : raw.split(/[,，、]/)).map((c) =>
      c
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .trim(),
    );
    // Keep empty cells so columns stay in place (an empty 会社名 must not shift 担当者名 into it).
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    const emailIndex = cells.findIndex((c) => c.includes('@'));
    if (emailIndex === -1) {
      if (!isFirst) errors.push({ line, text: lineText, reason: 'noEmail' });
      return;
    }
    const email = cells[emailIndex]!.toLowerCase();
    if (!EMAIL_LIKE.test(email) || !emailSchema.safeParse(email).success) {
      errors.push({ line, text: lineText, reason: 'invalidEmail' });
      return;
    }
    const others = cells.filter((_, i) => i !== emailIndex);
    const companyName = others[0]?.slice(0, 160);
    if (!companyName) {
      errors.push({ line, text: lineText, reason: 'noCompany' });
      return;
    }
    if (seen.has(email)) {
      errors.push({ line, text: lineText, reason: 'duplicate' });
      return;
    }
    seen.add(email);
    rows.push({ line, companyName, contactName: others[1]?.slice(0, 80) || null, email });
  });
  return { rows, errors };
}

// ---------------------------------------------------------------- campaigns

const subjectSchema = boundedText(1, 200).refine((s) => !/[\r\n]/.test(s), {
  message: 'outreach.error.subjectNewline',
});
const bodySchema = boundedText(1, 10_000).refine((s) => s.includes(OUTREACH_PLACEHOLDERS.link), {
  message: 'outreach.error.bodyNeedsLink',
});

export const OutreachDraftSchema = z.object({ subject: subjectSchema, body: bodySchema });
export type OutreachDraft = z.infer<typeof OutreachDraftSchema>;

export const PreviewOutreachSchema = OutreachDraftSchema.extend({
  contactId: z.string().uuid().optional(),
});
export type PreviewOutreachInput = z.infer<typeof PreviewOutreachSchema>;

export const CreateOutreachCampaignSchema = OutreachDraftSchema.extend({
  contactIds: z.array(z.string().uuid()).min(1).max(500),
});
export type CreateOutreachCampaignInput = z.infer<typeof CreateOutreachCampaignSchema>;

export const OutreachPreviewSchema = z.object({
  to: z.string(),
  subject: z.string(),
  text: z.string(),
});
export type OutreachPreview = z.infer<typeof OutreachPreviewSchema>;

export const OutreachCampaignSchema = z.object({
  id: z.string().uuid(),
  subject: z.string(),
  body: z.string(),
  status: OutreachCampaignStatusSchema,
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  total: z.number().int(),
  sent: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  clicked: z.number().int(),
  registered: z.number().int(),
});
export type OutreachCampaign = z.infer<typeof OutreachCampaignSchema>;

export const OutreachDeliverySchema = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  companyName: z.string(),
  contactName: z.string().nullable(),
  email: z.string(),
  status: OutreachDeliveryStatusSchema,
  error: z.string().nullable(),
  sentAt: z.string().nullable(),
  clickedAt: z.string().nullable(),
  registeredAt: z.string().nullable(),
});
export type OutreachDelivery = z.infer<typeof OutreachDeliverySchema>;

export const OutreachCampaignDetailSchema = OutreachCampaignSchema.extend({
  deliveries: z.array(OutreachDeliverySchema),
});
export type OutreachCampaignDetail = z.infer<typeof OutreachCampaignDetailSchema>;

export const OutreachStatusSchema = z.object({
  /** smtp = real mail; test = local mock (logged only); off = production without SMTP. */
  mode: z.enum(['smtp', 'test', 'off']),
  from: z.string(),
  intervalSeconds: z.number(),
});
export type OutreachStatus = z.infer<typeof OutreachStatusSchema>;

export const UnsubscribeSchema = z.object({ token: z.string().trim().min(10).max(100) });

// ---------------------------------------------------------------- rendering

export interface OutreachSender {
  companyName: string;
  address: string;
  tel: string;
  email: string;
}

/** Replace the placeholders; a missing person name becomes 「ご担当者」 (→ 「ご担当者様」). */
export function renderOutreachText(
  template: string,
  vars: { companyName: string; contactName?: string | null; link: string },
): string {
  return template
    .split(OUTREACH_PLACEHOLDERS.company)
    .join(vars.companyName)
    .split(OUTREACH_PLACEHOLDERS.person)
    .join(vars.contactName?.trim() || 'ご担当者')
    .split(OUTREACH_PLACEHOLDERS.link)
    .join(vars.link);
}

/** Sender details and opt-out, appended to every mail (特定電子メール法 表示義務). */
export function buildOutreachFooter(sender: OutreachSender, unsubscribeUrl: string): string {
  return [
    '――――――――――――――――――――',
    sender.companyName,
    sender.address,
    `TEL ${sender.tel}\u3000Mail ${sender.email}`,
    'このメールは、当社とお取引のある方にお送りしています。',
    '今後このようなご案内が不要な場合は、下記から配信を停止できます。',
    unsubscribeUrl,
  ].join('\n');
}

export function composeOutreachMail(
  draft: { subject: string; body: string },
  vars: { companyName: string; contactName?: string | null; link: string },
  sender: OutreachSender,
  unsubscribeUrl: string,
): { subject: string; text: string } {
  const subject = renderOutreachText(draft.subject, vars)
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const body = renderOutreachText(draft.body, vars).replace(/\s+$/, '');
  return { subject, text: `${body}\n\n${buildOutreachFooter(sender, unsubscribeUrl)}\n` };
}
