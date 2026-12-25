/**
 * Confluence Cloud serves pages under /wiki. Forge hands the site back as an origin in some
 * surfaces and as the wiki root in others, so the path is normalized once here rather than
 * guessed at each call site — a page link that works in the dashboard and 404s in the Jira task
 * (or the reverse) is the kind of split that only shows up after someone clicks it.
 */
export function confluencePageUrl(siteUrl, spaceKey = null, documentId = null) {
  if (!siteUrl || !documentId) return null;

  let base;
  try {
    const url = new URL(String(siteUrl));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }

  if (!base.endsWith('/wiki')) base = `${base}/wiki`;

  const id = encodeURIComponent(String(documentId));
  if (!spaceKey) return `${base}/pages/${id}`;
  return `${base}/spaces/${encodeURIComponent(String(spaceKey))}/pages/${id}`;
}
