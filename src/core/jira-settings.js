/**
 * Jira handoff settings. The target project and issue type are configuration, not model output:
 * a reviewer clicking "Create Jira task" should know exactly where the issue will land.
 *
 * Only `write:jira-work` is needed for this handoff. Project and issue type are typed in by an
 * admin, so there is no extra `read:jira-work` scope for pickers yet.
 */

export const JIRA_PROJECT_KEY = 'jira.project_key';
export const JIRA_ISSUE_TYPE_KEY = 'jira.issue_type';
export const DEFAULT_JIRA_ISSUE_TYPE = 'Task';
export const MAX_JIRA_ISSUE_TYPE_LENGTH = 60;

/** Jira project keys are uppercase letters, digits and underscores, starting with a letter. */
export function isValidJiraProjectKey(value) {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,19}$/.test(value);
}

export function normaliseJiraProjectKey(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().toUpperCase();
}

/**
 * Stored settings as the admin screen and the create-issue use case need them.
 * `issueType` stays null when unset so the screen's placeholder can show the default instead of
 * writing the default down as if it had been chosen.
 */
export async function readJiraSettings({ configRepository } = {}) {
  if (!configRepository) {
    return {
      projectKey: null,
      issueType: null,
      defaultIssueType: DEFAULT_JIRA_ISSUE_TYPE,
      configured: false,
    };
  }

  const [projectKeyValue, issueTypeValue] = await Promise.all([
    configRepository.get(JIRA_PROJECT_KEY),
    configRepository.get(JIRA_ISSUE_TYPE_KEY),
  ]);

  const projectKey = projectKeyValue ? normaliseJiraProjectKey(projectKeyValue) : null;
  const issueType = issueTypeValue ? String(issueTypeValue).trim() : null;

  return {
    projectKey: projectKey || null,
    issueType: issueType || null,
    defaultIssueType: DEFAULT_JIRA_ISSUE_TYPE,
    configured: Boolean(projectKey && isValidJiraProjectKey(projectKey)),
  };
}
