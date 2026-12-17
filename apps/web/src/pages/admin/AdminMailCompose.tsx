import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_OUTREACH_BODY,
  DEFAULT_OUTREACH_SUBJECT,
  OUTREACH_PLACEHOLDERS,
  type OutreachCampaignDetail,
  type OutreachContact,
  type OutreachPreview,
} from '@ars/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyState, ErrorState, Field, Loading, PageHeader } from '../../components/ui';
import { Badge, Button, ConfirmDialog, Icons, useToast } from '../../design';
import { api, ApiError } from '../../lib/api';
import { localizeError, localizeFieldErrors } from '../../lib/errors';
import { contactState, MailModeNotice, STATE_TONE, useOutreachStatus } from './shared';

const DRAFT_KEY = 'ars.outreachDraft';

function loadDraft(): { subject: string; body: string } {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw) as { subject?: unknown; body?: unknown };
      if (typeof d.subject === 'string' && typeof d.body === 'string') {
        return { subject: d.subject, body: d.body };
      }
    }
  } catch {
    /* ignore a broken draft */
  }
  return { subject: DEFAULT_OUTREACH_SUBJECT, body: DEFAULT_OUTREACH_BODY };
}

export default function AdminMailCompose(): JSX.Element {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const status = useOutreachStatus();
  const [draft] = useState(loadDraft);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<OutreachPreview | null>(null);
  const [error, setError] = useState<unknown>(null);

  const contacts = useQuery({
    queryKey: ['outreach-contacts'],
    queryFn: () => api.get<OutreachContact[]>('/admin/outreach/contacts'),
  });

  // Keep the draft across visits (this browser only).
  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ subject, body }));
  }, [subject, body]);

  // Start with every partner that has not been mailed yet.
  const mailable = useMemo(
    () => (contacts.data ?? []).filter((c) => !c.unsubscribedAt),
    [contacts.data],
  );
  const unsent = useMemo(
    () => mailable.filter((c) => !c.lastSentAt && !c.registeredAt),
    [mailable],
  );
  const [initialised, setInitialised] = useState(false);
  useEffect(() => {
    if (initialised || !contacts.data) return;
    setSelected(new Set(unsent.map((c) => c.id)));
    setInitialised(true);
  }, [contacts.data, unsent, initialised]);

  const payload = { subject, body };
  const showPreview = useMutation({
    mutationFn: () => {
      const first = mailable.find((c) => selected.has(c.id));
      return api.post<OutreachPreview>('/admin/outreach/preview', {
        ...payload,
        ...(first ? { contactId: first.id } : {}),
      });
    },
    onSuccess: (p) => {
      setPreview(p);
      setError(null);
    },
    onError: setError,
  });
  const testSend = useMutation({
    mutationFn: () => api.post<{ to: string }>('/admin/outreach/test', payload),
    onSuccess: (r) => {
      setError(null);
      toast(t('outreach.compose.testSent', { email: r.to }), 'success');
    },
    onError: (err) => {
      setError(err);
      const detail =
        err instanceof ApiError ? err.details.find((d) => d.path === 'smtp') : undefined;
      toast(`${localizeError(t, err)}${detail ? `（${detail.message}）` : ''}`, 'danger');
    },
  });
  const send = useMutation({
    mutationFn: () =>
      api.post<OutreachCampaignDetail>('/admin/outreach/campaigns', {
        ...payload,
        contactIds: Array.from(selected),
      }),
    onSuccess: (campaign) => {
      localStorage.removeItem(DRAFT_KEY);
      void qc.invalidateQueries({ queryKey: ['outreach-contacts'] });
      void qc.invalidateQueries({ queryKey: ['outreach-campaigns'] });
      navigate(`/admin/mail/${campaign.id}`);
    },
    onError: (err) => {
      setError(err);
      toast(localizeError(t, err), 'danger');
    },
  });

  if (contacts.isLoading) return <Loading />;
  if (contacts.error)
    return <ErrorState error={contacts.error} onRetry={() => contacts.refetch()} />;

  const fieldErrors = localizeFieldErrors(t, error);
  const count = selected.size;
  const seconds = status.data?.intervalSeconds ?? 20;
  const minutes = Math.max(1, Math.ceil((Math.max(count - 1, 0) * seconds) / 60));
  const sendingBlocked = status.data?.mode === 'off';
  const placeholders = {
    company: OUTREACH_PLACEHOLDERS.company,
    person: OUTREACH_PLACEHOLDERS.person,
    link: OUTREACH_PLACEHOLDERS.link,
  };

  function toggle(id: string): void {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section className="stack">
      <Link to="/admin/mail" className="meta-item">
        <Icons.ChevronLeft size={16} aria-hidden="true" />
        {t('nav.adminMail')}
      </Link>
      <PageHeader
        title={t('outreach.contacts.composeMail')}
        desc={t('pageDesc.adminMailCompose')}
      />
      <MailModeNotice status={status.data} />

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card stack">
          <Field
            label={t('outreach.compose.subject')}
            htmlFor="om-subject"
            error={fieldErrors.subject}
          >
            <input id="om-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field
            label={t('outreach.compose.body')}
            htmlFor="om-body"
            error={fieldErrors.body}
            hint={t('outreach.compose.placeholdersHelp', placeholders)}
          >
            <textarea
              id="om-body"
              rows={18}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              style={{ lineHeight: 1.7 }}
            />
          </Field>
          <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
            {t('outreach.compose.footerHelp')} {t('outreach.compose.draftSaved')}
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              loading={showPreview.isPending}
              onClick={() => showPreview.mutate()}
            >
              {t('outreach.compose.preview')}
            </Button>
            <Button
              variant="secondary"
              loading={testSend.isPending}
              disabled={sendingBlocked}
              onClick={() => testSend.mutate()}
            >
              {t('outreach.compose.testSend')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setSubject(DEFAULT_OUTREACH_SUBJECT);
                setBody(DEFAULT_OUTREACH_BODY);
                setPreview(null);
              }}
            >
              {t('outreach.compose.resetTemplate')}
            </Button>
          </div>
          {preview ? (
            <div className="card" style={{ background: 'var(--color-surface-2, #f8fafc)' }}>
              <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
                {t('outreach.compose.to')}：{preview.to}
              </p>
              <p style={{ margin: 'var(--space-2) 0' }}>
                <strong>{preview.subject}</strong>
              </p>
              <pre
                style={{
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontFamily: 'inherit',
                  fontSize: 'var(--text-sm)',
                  lineHeight: 1.7,
                  margin: 0,
                }}
              >
                {preview.text}
              </pre>
            </div>
          ) : null}
        </div>

        <div className="card stack">
          <h2 style={{ margin: 0 }}>{t('outreach.compose.recipients')}</h2>
          {mailable.length === 0 ? (
            <EmptyState message={t('outreach.compose.noContacts')} />
          ) : (
            <>
              <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelected(new Set(unsent.map((c) => c.id)))}
                >
                  {t('outreach.compose.selectUnsent')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelected(new Set(mailable.map((c) => c.id)))}
                >
                  {t('outreach.compose.selectAll')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                  {t('outreach.compose.clear')}
                </Button>
              </div>
              <p className="muted" style={{ margin: 0 }} aria-live="polite">
                {t('outreach.compose.selected', { count })}
              </p>
              <ul className="list-reset stack" style={{ maxHeight: 460, overflowY: 'auto' }}>
                {(contacts.data ?? []).map((c) => {
                  const state = contactState(c);
                  const disabled = Boolean(c.unsubscribedAt);
                  return (
                    <li key={c.id}>
                      <label
                        className="row"
                        style={{ alignItems: 'flex-start', opacity: disabled ? 0.55 : 1 }}
                      >
                        <input
                          type="checkbox"
                          style={{ width: 'auto', marginTop: 4 }}
                          disabled={disabled}
                          checked={!disabled && selected.has(c.id)}
                          onChange={() => toggle(c.id)}
                        />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <strong>{c.companyName}</strong>
                          {c.contactName ? `\u3000${c.contactName}` : ''}
                          <span
                            className="muted"
                            style={{ display: 'block', fontSize: 'var(--text-sm)' }}
                          >
                            {c.email}
                          </span>
                        </span>
                        <Badge tone={STATE_TONE[state]}>{t(`outreach.state.${state}`)}</Badge>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <ConfirmDialog
                trigger={
                  <Button disabled={count === 0 || sendingBlocked}>
                    <Icons.ArrowRight size={16} aria-hidden="true" />
                    {t('outreach.compose.send', { count })}
                  </Button>
                }
                title={t('outreach.compose.confirmTitle', { count })}
                description={t('outreach.compose.confirmBody', { seconds, minutes })}
                confirmLabel={t('outreach.compose.confirmSend')}
                onConfirm={() =>
                  send.mutateAsync().then(
                    () => undefined,
                    () => undefined,
                  )
                }
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
