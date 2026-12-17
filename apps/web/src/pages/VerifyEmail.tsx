import { useState } from 'react';
import type { UserRole } from '@ars/shared';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { homePathFor } from '../lib/roles';
import { localizeError } from '../lib/errors';
import { Field } from '../components/ui';
import { AuthShell } from './AuthShell';

export default function VerifyEmail(): JSX.Element {
  const { t } = useTranslation();
  const { verifyEmail, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? {}) as { token?: string; role?: UserRole };
  const [token, setToken] = useState(state.token ?? '');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyEmail(token);
      const role = state.role ?? user?.role;
      navigate(homePathFor(role));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title={t('auth.verifyEmailTitle')}>
      <p className="muted">{t('auth.verifyEmailHint')}</p>
      {state.token ? (
        <p className="muted" data-testid="dev-token">
          {t('auth.devTokenHint')} <code>{state.token}</code>
        </p>
      ) : null}
      <form onSubmit={submit} noValidate>
        <Field label={t('auth.verifyEmailTitle')} htmlFor="token">
          <input id="token" required value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        {error ? (
          <div className="field-error" role="alert">
            {localizeError(t, error)}
          </div>
        ) : null}
        <div className="row">
          <button type="submit" disabled={busy}>
            {t('auth.verifyEmailButton')}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => navigate(homePathFor(state.role ?? user?.role))}
          >
            {t('common.back')}
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
