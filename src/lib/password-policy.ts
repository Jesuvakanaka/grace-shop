export const MIN_PASSWORD_LENGTH = 12;

export interface PasswordChangeInput {
  username: string;
  currentPassword?: unknown;
  newPassword?: unknown;
}

export type ValidationResult = { ok: true } | { ok: false; error: string };

/** The rules for a password somebody chooses for the first time, or through a link. */
export function validateNewPassword(username: string, newPassword: unknown): ValidationResult {
  if (typeof newPassword !== 'string' || newPassword.trim().length === 0) return { ok: false, error: 'Choose a password.' };
  if (newPassword.length < MIN_PASSWORD_LENGTH) return { ok: false, error: `Use at least ${MIN_PASSWORD_LENGTH} letters, numbers or signs. A short sentence is easy to remember.` };
  if (newPassword.trim().toLowerCase() === username.trim().toLowerCase()) return { ok: false, error: 'The password must not be the same as the sign-in name.' };
  return { ok: true };
}

/** Pure validation for a password change. No I/O; the route checks the current password hash. */
export function validatePasswordChange({ username, currentPassword, newPassword }: PasswordChangeInput): ValidationResult {
  if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
    return { ok: false, error: 'Current password is required' };
  }
  if (typeof newPassword !== 'string' || newPassword.length === 0) {
    return { ok: false, error: 'New password is required' };
  }
  if (newPassword.trim().length === 0) {
    return { ok: false, error: 'New password cannot be blank' };
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  if (newPassword.trim().toLowerCase() === username.trim().toLowerCase()) {
    return { ok: false, error: 'New password must not be the same as your username' };
  }
  if (newPassword === currentPassword) {
    return { ok: false, error: 'New password must be different from the current password' };
  }
  return { ok: true };
}
