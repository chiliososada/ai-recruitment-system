import type { OutreachContact, OutreachStatus } from '@ars/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { InlineAlert } from '../../design';
import { api } from '../../lib/api';

export type ContactState = 'registered' | 'unsubscribed' | 'clicked' | 'sent' | 'failed' | 'unsent';

/** The single most useful status of a partner, for the list badge. */
export function contactState(c: OutreachContact): ContactState {
  if (c.registeredAt) return 'registered';
  if (c.unsubscribedAt) return 'unsubscribed';
  if (c.lastClickedAt) return 'clicked';
  // The latest attempt bounced → the address probably needs fixing.
  if (c.lastFailedAt && (!c.lastSentAt || c.lastFailedAt > c.lastSentAt)) return 'failed';
  if (c.lastSentAt) return 'sent';
  return 'unsent';
}

export const STATE_TONE: Record<
  ContactState,
  'neutral' | 'success' | 'warning' | 'danger' | 'info'
> = {
  registered: 'success',
  unsubscribed: 'warning',
  clicked: 'info',
  sent: 'neutral',
  failed: 'danger',
  unsent: 'neutral',
};

export function useOutreachStatus() {
  return useQuery({
    queryKey: ['outreach-status'],
    queryFn: () => api.get<OutreachStatus>('/admin/outreach/status'),
    staleTime: 60_000,
  });
}

/** Tells the operator when mail will not really go out. */
export function MailModeNotice({
  status,
}: {
  status: OutreachStatus | undefined;
}): JSX.Element | null {
  const { t } = useTranslation();
  if (!status) return null;
  if (status.mode === 'smtp') {
    return (
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
        {t('outreach.mail.from', { from: status.from })}
      </p>
    );
  }
  return (
    <InlineAlert tone={status.mode === 'off' ? 'danger' : 'warning'}>
      {status.mode === 'off' ? t('outreach.mail.notConfigured') : t('outreach.mail.testMode')}
    </InlineAlert>
  );
}
