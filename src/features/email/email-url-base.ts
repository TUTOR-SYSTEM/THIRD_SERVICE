/**
 * Resolves the public base URL used in emails (verify-email link, account-created login link).
 * Report F-28: production must never silently ship `http://localhost:3000` links — the old code
 * only warned when the variable was unset, so a localhost value deployed as-is produced dead links.
 */
export const DEFAULT_PASSWORD_RESET_URL_BASE = 'http://localhost:3000';

function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]'
  );
}

export function resolvePasswordResetUrlBase(
  raw: string | undefined,
  nodeEnv: string | undefined,
): string {
  const value = (raw ?? '').trim() || DEFAULT_PASSWORD_RESET_URL_BASE;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('PASSWORD_RESET_URL_BASE must be an absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('PASSWORD_RESET_URL_BASE must use http or https');
  }
  if (url.username || url.password) {
    throw new Error('PASSWORD_RESET_URL_BASE must not contain credentials');
  }
  if (url.search || url.hash) {
    throw new Error('PASSWORD_RESET_URL_BASE must be a base URL without query or fragment');
  }

  if (nodeEnv === 'production') {
    const explicit = Boolean((raw ?? '').trim());
    if (!explicit || isLocalHostname(url.hostname) || url.protocol !== 'https:') {
      throw new Error(
        'PASSWORD_RESET_URL_BASE must be a public https URL in production (e.g. https://tutor.example.com)',
      );
    }
  }

  // Links are appended as `${base}/verify-email...`, so a trailing slash would produce `//`.
  return value.replace(/\/+$/, '');
}
