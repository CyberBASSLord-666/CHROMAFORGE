/**
 * Explicit legacy entry for existing workflow checks; retain queries and native credentials.
 * @param {string | URL} input
 * @param {string | URL} [base]
 */
export function legacyURL(input, base) {
  const url = new URL(input, base);
  url.searchParams.set('workspace', 'legacy');
  return url.href;
}
