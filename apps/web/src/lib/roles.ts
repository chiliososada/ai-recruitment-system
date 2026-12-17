import type { UserRole } from '@ars/shared';

/** The page each kind of account starts on after signing in. */
export function homePathFor(role: UserRole | undefined): string {
  if (role === 'admin') return '/admin/contacts';
  if (role === 'company_member') return '/console';
  return '/me';
}
