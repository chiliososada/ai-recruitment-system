import type { OutreachCampaignDetail, OutreachDelivery } from '@ars/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Loading, PageHeader } from '../../components/ui';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Icons,
  StatCard,
  useToast,
  type Column,
} from '../../design';
import { api } from '../../lib/api';
import { localizeError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { CAMPAIGN_TONE } from './AdminMail';

const DELIVERY_TONE = {
  queued: 'neutral',
  sent: 'success',
  failed: 'danger',
  skipped: 'neutral',
} as const;

export default function AdminMailDetail(): JSX.Element {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ['outreach-campaign', id];

  const campaign = useQuery({
    queryKey: key,
    queryFn: () => api.get<OutreachCampaignDetail>(`/admin/outreach/campaigns/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'sending' ? 5_000 : false),
  });
  const cancel = useMutation({
    mutationFn: () => api.post<OutreachCampaignDetail>(`/admin/outreach/campaigns/${id}/cancel`),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      void qc.invalidateQueries({ queryKey: ['outreach-campaigns'] });
      toast(t('outreach.detail.canceled'), 'success');
    },
    onError: (err) => toast(localizeError(t, err), 'danger'),
  });

  if (campaign.isLoading) return <Loading />;
  if (campaign.error)
    return <ErrorState error={campaign.error} onRetry={() => campaign.refetch()} />;
  const c = campaign.data!;
  const queued = c.deliveries.filter((d) => d.status === 'queued').length;
  const when = (iso: string | null) => formatDateTime(iso, i18n.language) || '—';

  function note(d: OutreachDelivery): string {
    if (!d.error) return '';
    if (d.error === 'unsubscribed' || d.error === 'canceled') {
      return t(`outreach.detail.reason.${d.error}`);
    }
    return d.error;
  }

  const columns: Column<OutreachDelivery>[] = [
    {
      key: 'recipient',
      header: t('outreach.detail.recipient'),
      render: (d) => (
        <span>
          <strong>{d.companyName}</strong>
          {d.contactName ? `\u3000${d.contactName}` : ''}
          <span className="muted" style={{ display: 'block', fontSize: 'var(--text-sm)' }}>
            {d.email}
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('outreach.mail.statusLabel'),
      render: (d) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <Badge tone={DELIVERY_TONE[d.status]}>{t(`outreach.detail.delivery.${d.status}`)}</Badge>
        </span>
      ),
    },
    { key: 'sentAt', header: t('outreach.detail.sentAt'), render: (d) => when(d.sentAt) },
    { key: 'clickedAt', header: t('outreach.detail.clickedAt'), render: (d) => when(d.clickedAt) },
    {
      key: 'registeredAt',
      header: t('outreach.detail.registeredAt'),
      render: (d) => when(d.registeredAt),
    },
    {
      key: 'note',
      header: t('outreach.detail.note'),
      render: (d) => (
        <span className="muted" style={{ fontSize: 'var(--text-sm)', wordBreak: 'break-word' }}>
          {note(d)}
        </span>
      ),
    },
  ];

  return (
    <section className="stack">
      <Link to="/admin/mail" className="meta-item">
        <Icons.ChevronLeft size={16} aria-hidden="true" />
        {t('outreach.detail.back')}
      </Link>
      <PageHeader
        title={c.subject}
        desc={`${when(c.createdAt)}\u3000${t('pageDesc.adminMailDetail')}`}
        actions={
          <>
            <Badge tone={CAMPAIGN_TONE[c.status]}>{t(`outreach.mail.status.${c.status}`)}</Badge>
            {c.status === 'sending' && queued > 0 ? (
              <ConfirmDialog
                trigger={
                  <Button variant="danger" size="sm">
                    {t('outreach.detail.cancel')}
                  </Button>
                }
                title={t('outreach.detail.cancelTitle', { count: queued })}
                confirmLabel={t('outreach.detail.cancel')}
                destructive
                onConfirm={() =>
                  cancel.mutateAsync().then(
                    () => undefined,
                    () => undefined,
                  )
                }
              />
            ) : null}
          </>
        }
      />
      {c.status === 'sending' ? (
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }} aria-live="polite">
          {t('outreach.detail.autoRefresh')}
        </p>
      ) : null}

      <div className="grid cols-4">
        <StatCard label={t('outreach.mail.progress')} value={`${c.sent} / ${c.total}`} />
        <StatCard label={t('outreach.mail.failed')} value={c.failed} />
        <StatCard label={t('outreach.mail.clicked')} value={c.clicked} />
        <StatCard label={t('outreach.mail.registered')} value={c.registered} />
      </div>

      <DataTable
        columns={columns}
        rows={c.deliveries}
        getRowKey={(d) => d.id}
        caption={t('outreach.detail.caption')}
      />

      <details className="card">
        <summary>{t('outreach.detail.sentBody')}</summary>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontFamily: 'inherit',
            fontSize: 'var(--text-sm)',
            lineHeight: 1.7,
            marginBottom: 0,
          }}
        >
          {c.body}
        </pre>
      </details>
    </section>
  );
}
