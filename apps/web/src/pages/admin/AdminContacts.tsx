import { useEffect, useMemo, useState } from 'react';
import type { OutreachContact, OutreachImportResult } from '@ars/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ErrorState, Field, Loading, PageHeader } from '../../components/ui';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  Icons,
  InlineAlert,
  useToast,
  type Column,
} from '../../design';
import { api } from '../../lib/api';
import { localizeError, localizeFieldErrors } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { contactState, STATE_TONE } from './shared';

const CONTACTS_KEY = ['outreach-contacts'];

export default function AdminContacts(): JSX.Element {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<OutreachContact | 'new' | null>(null);
  const [pasting, setPasting] = useState(false);

  const contacts = useQuery({
    queryKey: CONTACTS_KEY,
    queryFn: () => api.get<OutreachContact[]>('/admin/outreach/contacts'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/admin/outreach/contacts/${id}`),
    onSuccess: () => {
      toast(t('outreach.contacts.deleted'), 'success');
      void qc.invalidateQueries({ queryKey: CONTACTS_KEY });
    },
    onError: (err) => toast(localizeError(t, err), 'danger'),
  });

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = contacts.data ?? [];
    if (!q) return all;
    return all.filter((c) =>
      [c.companyName, c.contactName ?? '', c.email, c.note ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      ),
    );
  }, [contacts.data, query]);

  if (contacts.isLoading) return <Loading />;
  if (contacts.error)
    return <ErrorState error={contacts.error} onRetry={() => contacts.refetch()} />;

  const columns: Column<OutreachContact>[] = [
    {
      key: 'company',
      header: t('outreach.contacts.companyName'),
      render: (c) => (
        <span>
          <strong>{c.companyName}</strong>
          {c.contactName ? (
            <span className="muted" style={{ display: 'block', fontSize: 'var(--text-sm)' }}>
              {c.contactName}
            </span>
          ) : null}
          {c.note ? (
            <span className="muted" style={{ display: 'block', fontSize: 'var(--text-xs)' }}>
              {c.note}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'email', header: t('outreach.contacts.email'), render: (c) => c.email },
    {
      key: 'state',
      header: t('outreach.contacts.state'),
      render: (c) => {
        const state = contactState(c);
        return (
          <span style={{ whiteSpace: 'nowrap' }}>
            <Badge tone={STATE_TONE[state]}>{t(`outreach.state.${state}`)}</Badge>
          </span>
        );
      },
    },
    {
      key: 'lastSent',
      header: t('outreach.contacts.lastSent'),
      render: (c) => formatDate(c.lastSentAt, i18n.language) || '—',
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (c) => (
        <span className="row" style={{ justifyContent: 'flex-end', gap: 'var(--space-1)' }}>
          <Button variant="ghost" size="sm" onClick={() => setEditing(c)}>
            {t('common.edit')}
          </Button>
          <ConfirmDialog
            trigger={
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${t('common.delete')} ${c.companyName}`}
              >
                <Icons.Trash2 size={16} aria-hidden="true" />
              </Button>
            }
            title={t('outreach.contacts.deleteTitle', { name: c.companyName })}
            description={t('outreach.contacts.deleteNote')}
            confirmLabel={t('common.delete')}
            destructive
            onConfirm={() =>
              remove.mutateAsync(c.id).then(
                () => undefined,
                () => undefined,
              )
            }
          />
        </span>
      ),
    },
  ];

  const total = contacts.data?.length ?? 0;

  return (
    <section className="stack">
      <PageHeader
        title={t('nav.adminContacts')}
        desc={t('pageDesc.adminContacts')}
        actions={
          <>
            <Button variant="secondary" onClick={() => setPasting(true)}>
              <Icons.ClipboardList size={16} aria-hidden="true" />
              {t('outreach.contacts.paste')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing('new')}>
              <Icons.Plus size={16} aria-hidden="true" />
              {t('outreach.contacts.add')}
            </Button>
            {total > 0 ? (
              <Button asChild>
                <Link to="/admin/mail/new">
                  <Icons.MessageSquare size={16} aria-hidden="true" />
                  {t('outreach.contacts.composeMail')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {total > 0 ? (
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            style={{ maxWidth: 320 }}
          />
          <span className="muted" style={{ fontSize: 'var(--text-sm)' }}>
            {t('outreach.contacts.total', { count: total })}
          </span>
        </div>
      ) : null}

      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(c) => c.id}
        caption={t('outreach.contacts.caption')}
        emptyMessage={total === 0 ? t('outreach.contacts.empty') : t('common.empty')}
      />

      <ContactDialog
        contact={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
      />
      <PasteDialog open={pasting} onOpenChange={setPasting} />
    </section>
  );
}

function ContactDialog({
  contact,
  open,
  onOpenChange,
}: {
  contact: OutreachContact | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const { t } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!open) return;
    setCompanyName(contact?.companyName ?? '');
    setContactName(contact?.contactName ?? '');
    setEmail(contact?.email ?? '');
    setNote(contact?.note ?? '');
    setError(null);
  }, [open, contact]);

  const save = useMutation({
    mutationFn: () => {
      const body = { companyName, contactName, email, note };
      return contact
        ? api.patch<OutreachContact>(`/admin/outreach/contacts/${contact.id}`, body)
        : api.post<OutreachContact>('/admin/outreach/contacts', body);
    },
    onSuccess: () => {
      toast(t(contact ? 'outreach.contacts.saved' : 'outreach.contacts.added'), 'success');
      void qc.invalidateQueries({ queryKey: CONTACTS_KEY });
      onOpenChange(false);
    },
    onError: setError,
  });
  const fieldErrors = localizeFieldErrors(t, error);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={contact ? t('outreach.contacts.edit') : t('outreach.contacts.add')}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        noValidate
      >
        <Field
          label={t('outreach.contacts.companyName')}
          htmlFor="oc-company"
          required
          error={fieldErrors.companyName}
        >
          <input
            id="oc-company"
            required
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
          />
        </Field>
        <Field label={t('outreach.contacts.contactName')} htmlFor="oc-person">
          <input
            id="oc-person"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </Field>
        <Field
          label={t('outreach.contacts.email')}
          htmlFor="oc-email"
          required
          error={fieldErrors.email}
        >
          <input
            id="oc-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label={t('outreach.contacts.note')} htmlFor="oc-note" error={fieldErrors.note}>
          <textarea id="oc-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && Object.keys(fieldErrors).length === 0 ? (
          <div className="field-error" role="alert">
            {localizeError(t, error)}
          </div>
        ) : null}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PasteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const { t } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [result, setResult] = useState<OutreachImportResult | null>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setResult(null);
    }
  }, [open]);

  const check = useMutation({
    mutationFn: () =>
      api.post<OutreachImportResult>('/admin/outreach/contacts/import', { text, dryRun: true }),
    onSuccess: setResult,
    onError: (err) => toast(localizeError(t, err), 'danger'),
  });
  const commit = useMutation({
    mutationFn: () => api.post<OutreachImportResult>('/admin/outreach/contacts/import', { text }),
    onSuccess: (r) => {
      toast(t('outreach.paste.done', { count: r.added }), 'success');
      void qc.invalidateQueries({ queryKey: CONTACTS_KEY });
      onOpenChange(false);
    },
    onError: (err) => toast(localizeError(t, err), 'danger'),
  });

  const ready = result?.rows.length ?? 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('outreach.paste.title')}
      description={t('outreach.paste.help')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="secondary"
            disabled={!text.trim()}
            loading={check.isPending}
            onClick={() => check.mutate()}
          >
            {t('outreach.paste.check')}
          </Button>
          <Button disabled={ready === 0} loading={commit.isPending} onClick={() => commit.mutate()}>
            {t('outreach.paste.submit', { count: ready })}
          </Button>
        </>
      }
    >
      <textarea
        aria-label={t('outreach.paste.title')}
        rows={8}
        value={text}
        placeholder={t('outreach.paste.placeholder')}
        onChange={(e) => {
          setText(e.target.value);
          setResult(null);
        }}
        style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 'var(--text-sm)' }}
      />
      {result ? (
        <div className="stack" style={{ marginTop: 'var(--space-3)' }}>
          <InlineAlert tone={ready > 0 ? 'success' : 'warning'}>
            {ready > 0 ? t('outreach.paste.ready', { count: ready }) : t('outreach.paste.nothing')}
          </InlineAlert>
          {ready > 0 ? (
            <ul
              className="list-reset"
              style={{ maxHeight: 180, overflowY: 'auto', fontSize: 'var(--text-sm)' }}
            >
              {result.rows.map((r) => (
                <li key={r.line}>
                  {r.companyName}
                  {r.contactName ? `\u3000${r.contactName}` : ''}
                  <span className="muted">
                    {'\u3000'}
                    {r.email}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {result.errors.length > 0 ? (
            <details open={ready === 0}>
              <summary>{t('outreach.paste.skippedTitle', { count: result.errors.length })}</summary>
              <ul className="list-reset" style={{ fontSize: 'var(--text-sm)' }}>
                {result.errors.map((e) => (
                  <li key={`${e.line}-${e.reason}`}>
                    {t('outreach.paste.line', { line: e.line })}：
                    {t(`outreach.paste.reason.${e.reason}`)}
                    <span className="muted">
                      {'\u3000'}
                      {e.text}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
