import { JiraPort } from '../../ports/jira-port.js';

/**
 * The real Jira transport.
 *
 * Requests run `.asUser()`: creating a task is a reviewer's action, so Jira enforces that
 * reviewer's own create permission. `.asApp()` would turn the handoff into the app doing work
 * on its own and would hide a missing permission behind an app-level identity.
 *
 * The default request is imported lazily because `@forge/api` only resolves in the Forge
 * runtime; tests inject `request` and inspect the exact payload sent to Jira.
 */

const CREATE_ISSUE_PATH = '/rest/api/3/issue';
const MAX_SUMMARY_LENGTH = 255;

/** Jira Cloud REST v3 takes a description as Atlassian Document Format (ADF). */
export function textToAdf(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const content = lines.map((line) => ({
    type: 'paragraph',
    ...(line === ''
      ? {}
      : {
          content: [{ type: 'text', text: line }],
        }),
  }));

  return { type: 'doc', version: 1, content };
}

/**
 * Jira's create response carries an API `self` link instead of a browser URL. Derive the
 * browse link from the response origin when possible; the host shape can differ between
 * proxy and direct responses, so a missing/unparseable URL stays null rather than guessed.
 */
export function browseUrlFromSelf(self, key) {
  if (!self || !key) return null;
  try {
    const url = new URL(String(self));
    return `${url.origin}/browse/${encodeURIComponent(String(key))}`;
  } catch {
    return null;
  }
}

export class ForgeJiraClient extends JiraPort {
  constructor({ request = defaultCreateIssueRequest, linkRequest = defaultLinkIssueRequest } = {}) {
    super();
    this.request = request;
    this.linkRequest = linkRequest;
  }

  async createIssue({ projectKey, issueType, summary, description }) {
    if (!projectKey) throw new TypeError('createIssue needs projectKey');
    if (!issueType) throw new TypeError('createIssue needs issueType');
    if (!summary) throw new TypeError('createIssue needs summary');

    const payload = {
      fields: {
        project: { key: String(projectKey) },
        issuetype: { name: String(issueType) },
        summary: String(summary).slice(0, MAX_SUMMARY_LENGTH),
        description: textToAdf(description ?? ''),
      },
    };

    const created = await this.request(payload);
    const key = created?.key ? String(created.key) : '';
    if (!key) {
      throw Object.assign(new Error('Jira created no issue key'), { code: 'JIRA_REQUEST_FAILED' });
    }

    return {
      key,
      id: created?.id ? String(created.id) : null,
      url: browseUrlFromSelf(created?.self, key),
    };
  }

  async linkIssueToPage({ issueKey, url, title = null }) {
    if (!issueKey || !url) return false;
    await this.linkRequest(issueKey, {
      object: {
        url: String(url),
        title: String(title || 'Confluence page'),
      },
      relationship: 'relates to',
    });
    return true;
  }
}

async function defaultLinkIssueRequest(issueKey, payload) {
  const { default: api, assumeTrustedRoute } = await import('@forge/api');
  const response = await api
    .asUser()
    .requestJira(
      assumeTrustedRoute(`/rest/api/3/issue/${encodeURIComponent(String(issueKey))}/remotelink`),
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw Object.assign(new Error(`Jira remote link failed with ${response.status}: ${String(body).slice(0, 300)}`), {
      code: 'JIRA_REQUEST_FAILED',
      status: response.status,
    });
  }
  return true;
}

async function defaultCreateIssueRequest(payload) {
  const { default: api, assumeTrustedRoute } = await import('@forge/api');
  const response = await api.asUser().requestJira(assumeTrustedRoute(CREATE_ISSUE_PATH), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const body = await response.text();
  if (!response.ok) {
    // The response body explains 400/401/403/404 (missing project, issue type or scope).
    // Never log or include request headers here — they carry the user's credentials.
    throw Object.assign(new Error(`Jira request failed with ${response.status}: ${String(body).slice(0, 300)}`), {
      code: 'JIRA_REQUEST_FAILED',
      status: response.status,
    });
  }

  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw Object.assign(new Error('Jira returned a non-JSON response'), { code: 'JIRA_REQUEST_FAILED' });
  }
}
