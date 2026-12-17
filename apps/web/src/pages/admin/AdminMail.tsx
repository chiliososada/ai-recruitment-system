import type { OutreachCampaign } from '@ars/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, PageHeader } from '../../components/ui';
import { Badge, Button, DataTable, Icons, type Column } from '../../design';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { MailModeNotice, useOutreachStatus } from './shared';

export const CAMPAIGN_TONE = {
  sending: 'warning',
  sent: 'success',
  canceled: 'neutral',
} as const;

export default function AdminMail(): JSX.Element {
  const { t, i18n } = useTranslation();
  const status = useOutreachStatus();
  const campaigns = useQuery({
    queryKey: ['outreach-campaigns'],
    queryFn: () => api.get<OutreachCampaign[]>('/admin/outreach/campaigns'),
    // Keep the progress moving while a campaign is still sending.
    refetchInterval: (q) =>
      (q.state.data ?? []).some((c) => c.status === 'sending') ? 5_000 : false,
  });

  if (campaigns.isLoading) return <Loading />;
  if (campaigns.error) {
    return <ErrorState error={campaigns.error} onRetry={() => campaigns.refetch()} />;
  }

  const columns: Column<OutreachCampaign>[] = [
    {
      key: 'createdAt',
      header: t('outreach.mail.createdAt'),
      render: (c) => formatDateTime(c.createdAt, i18n.language),
    },
    {
      key: 'subject',
      header: t('outreach.mail.subject'),
      render: (c) => (
        <Link to={`/admin/mail/${c.id}`}>
          <strong>{c.subject}</strong>
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('outreach.mail.statusLabel'),
      render: (c) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <Badge tone={CAMPAIGN_TONE[c.status]}>{t(`outreach.mail.status.${c.status}`)}</Badge>
        </span>
      ),
    },
    {
      key: 'progress',
      header: t('outreach.mail.progress'),
      align: 'right',
      render: (c) => `${c.sent} / ${c.total}`,
    },
    {
      key: 'failed',
      header: t('outreach.mail.failed'),
      align: 'right',
      render: (c) => c.failed,
    },
    {
      key: 'clicked',
      header: t('outreach.mail.clicked'),
      align: 'right',
      render: (c) => c.clicked,
    },
    {
      key: 'registered',
      header: t('outreach.mail.registered'),
      align: 'right',
      render: (c) => c.registered,
    },
  ];

  return (
    <section className="stack">
      <PageHeader
        title={t('nav.adminMail')}
        desc={t('pageDesc.adminMail')}
        actions={
          <Button asChild>
            <Link to="/admin/mail/new">
              <Icons.Plus size={16} aria-hidden="true" />
              {t('outreach.mail.newMail')}
            </Link>
          </Button>
        }
      />
      <MailModeNotice status={status.data} />
      <DataTable
        columns={columns}
        rows={campaigns.data ?? []}
        getRowKey={(c) => c.id}
        caption={t('outreach.mail.caption')}
        emptyMessage={t('outreach.mail.empty')}
      />
    </section>
  );
}
