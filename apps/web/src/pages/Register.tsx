import { useEffect, useState } from 'react';
import { SIGNUP_ROLES, type Locale, type SignupRole } from '@ars/shared';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { localizeError, localizeFieldErrors } from '../lib/errors';
import { Field } from '../components/ui';
import { AuthShell } from './AuthShell';

export default function Register(): JSX.Element {
  const { t, i18n } = useTranslation();
  const { register } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [params] = useSearchParams();
  // Partner invitation mails link to /register?invite=… (always a company sign-up).
  const invite = params.get('invite')?.slice(0, 100) || undefined;
  const [role, setRole] = useState<SignupRole>(
    invite || params.get('role') === 'company_member' ? 'company_member' : 'job_seeker',
  );
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const fieldErrors = localizeFieldErrors(t, error);

  useEffect(() => {
    if (!invite) return;
    // Count that the invitation link was opened (once; unknown links are ignored server-side).
    api.post(`/outreach/invites/${encodeURIComponent(invite)}/visit`).catch(() => undefined);
  }, [invite]);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await register({
        email,
        password,
        displayName,
        role,
        locale: i18n.language as Locale,
        ...(invite ? { invite } : {}),
      });
      navigate('/verify', { state: { token: session.devEmailVerificationToken, role } });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title={t('auth.registerTitle')}>
      {invite ? (
        <p className="muted" style={{ marginTop: 0 }}>
          {t('auth.inviteNotice')}
        </p>
      ) : null}
      <form onSubmit={submit} noValidate>
        <Field label={t('auth.role')} htmlFor="role">
          <select id="role" value={role} onChange={(e) => setRole(e.target.value as SignupRole)}>
            {SIGNUP_ROLES.map((r) => (
              <option key={r} value={r}>
                {r === 'job_seeker' ? t('auth.roleSeeker') : t('auth.roleCompany')}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('auth.displayName')} htmlFor="displayName">
          <input
            id="displayName"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </Field>
        <Field label={t('auth.email')} htmlFor="email" error={fieldErrors.email}>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label={t('auth.passwordLabel')} htmlFor="password" error={fieldErrors.password}>
          <input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && Object.keys(fieldErrors).length === 0 ? (
          <div className="field-error" role="alert">
            {localizeError(t, error)}
          </div>
        ) : null}
        <button type="submit" disabled={busy}>
          {busy ? t('common.loading') : t('auth.signUp')}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 'var(--space-4)' }}>
        {t('auth.alreadyHaveAccount')} <Link to="/login">{t('auth.signIn')}</Link>
      </p>
    </AuthShell>
  );
}
