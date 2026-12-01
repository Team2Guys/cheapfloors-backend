import { cronRequestAuthorized, cronSecretConfigured } from './cron-auth';

const SECRET = 's3cret-value-for-tests-1234';

describe('cron auth', () => {
  it('accepts the Bearer secret Vercel Cron sends', () => {
    expect(cronRequestAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it('rejects a wrong, missing or bare secret', () => {
    expect(cronRequestAuthorized('Bearer nope', SECRET)).toBe(false);
    expect(cronRequestAuthorized(undefined, SECRET)).toBe(false);
    expect(cronRequestAuthorized(SECRET, SECRET)).toBe(false);
  });

  it('stays closed when the secret is unset or too short', () => {
    expect(cronSecretConfigured(undefined)).toBe(false);
    expect(cronSecretConfigured('short')).toBe(false);
    expect(cronRequestAuthorized('Bearer ', undefined)).toBe(false);
    expect(cronRequestAuthorized('Bearer short', 'short')).toBe(false);
  });
});
