import { createHash, timingSafeEqual } from 'node:crypto';

/** Shorter secrets are treated as unset: the endpoint stays closed rather than guessable. */
export const MIN_CRON_SECRET_LENGTH = 16;

export const cronSecretConfigured = (secret: string | undefined): boolean =>
  (secret ?? '').trim().length >= MIN_CRON_SECRET_LENGTH;

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * True when the request carries `Authorization: Bearer <CRON_SECRET>`, which
 * is what Vercel Cron sends once CRON_SECRET is set on the project. Compared
 * in constant time.
 */
export const cronRequestAuthorized = (
  authorization: string | undefined,
  secret: string | undefined,
): boolean => {
  if (!cronSecretConfigured(secret) || !authorization) return false;
  return timingSafeEqual(
    digest(authorization.trim()),
    digest(`Bearer ${(secret ?? '').trim()}`),
  );
};
