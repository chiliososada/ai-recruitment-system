import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Button, InlineAlert } from '../design';
import { api } from '../lib/api';

/**
 * Opt-out page linked from every partner invitation mail. Opting out needs a click on purpose:
 * mail security scanners open links automatically, and that must not unsubscribe anyone.
 */
export default function Unsubscribe(): JSX.Element {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [done, setDone] = useState(false);
  const optOut = useMutation({
    mutationFn: () => api.post('/outreach/unsubscribe', { token }),
    onSuccess: () => setDone(true),
  });

  return (
    <section className="card stack" style={{ maxWidth: 560, margin: 'var(--space-8) auto' }}>
      <h1 style={{ margin: 0 }}>{t('unsubscribe.title')}</h1>
      {done ? (
        <InlineAlert tone="success" role="status">
          {t('unsubscribe.done')}
        </InlineAlert>
      ) : !token || optOut.isError ? (
        <InlineAlert tone="warning" role="alert">
          {t('unsubscribe.invalid')}
        </InlineAlert>
      ) : (
        <div className="stack">
          <p style={{ margin: 0 }}>{t('unsubscribe.body')}</p>
          <div>
            <Button loading={optOut.isPending} onClick={() => optOut.mutate()}>
              {t('unsubscribe.button')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
