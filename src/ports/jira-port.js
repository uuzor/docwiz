/**
 * Product boundary for creating a Jira issue. The core owns what a task carries; the adapter
 * owns the Jira REST/ADF transport. Keeping this port pure lets the handoff use case be tested
 * without Forge and makes it obvious that the write is user-scoped, never app-scoped.
 */

export class JiraPort {
  /**
   * Create one issue as the current user.
   *
   * @param {{projectKey: string, issueType: string, summary: string, description: string}} issue
   * @returns {Promise<{key: string, id: string|null, url: string|null}>}
   */
  async createIssue(_issue) {
    throw new Error('createIssue not implemented');
  }

  /**
   * Add a clickable remote link from the Jira issue back to the Confluence page. Optional so a
   * fake/older client can still create issues; the handoff records whether the link succeeded.
   *
   * @param {{issueKey: string, url: string, title?: string}} link
   * @returns {Promise<boolean>}
   */
  async linkIssueToPage(_link) {
    return false;
  }
}

export function assertJiraPort(client) {
  if (typeof client?.createIssue !== 'function') {
    throw new TypeError('JiraPort is missing: createIssue');
  }
  return client;
}
