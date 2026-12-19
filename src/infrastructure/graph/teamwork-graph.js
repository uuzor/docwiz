/**
 * Teamwork Graph transport — the W4 spike.
 *
 * TWG is user-scoped only: `api.asUser().requestTeamworkGraph(query, variables)`. Results are
 * permission-filtered for that user, and a missing scope returns empty data rather than an error,
 * so the caller has to be told what actually came back instead of assuming a shape.
 *
 * This module is deliberately thin. W4's first step is to learn the real schema and response shape
 * from a live call before an adapter, a cache or a link table is written against a guess — so the
 * only thing here is "send this document, give me the raw answer".
 */

/**
 * Discover which curated queries this app may run. Introspection is the cheapest question to ask
 * first: it needs no arguments, and its answer tells us the field names instead of trusting a
 * list from documentation that may have moved.
 */
export const GRAPH_INTROSPECTION = `query DocwizGraphFields {
  __schema {
    queryType {
      fields {
        name
        description
        args {
          name
          description
          type {
            kind
            name
            ofType {
              kind
              name
            }
          }
        }
      }
    }
  }
}`;

/**
 * Runs one query and never throws: a spike that dies on a network error tells us nothing.
 *
 * @returns {Promise<{ ok: boolean, status: number, body: string }>}
 */
export async function runGraphQuery(query, variables = {}, { request = null } = {}) {
  if (typeof query !== 'string' || query.trim() === '') {
    throw new TypeError('runGraphQuery needs a query');
  }

  try {
    const send = request ?? defaultRequest;
    return await send(query, variables);
  } catch (error) {
    return { ok: false, status: 0, body: `request failed: ${error?.message ?? error}` };
  }
}

async function defaultRequest(query, variables) {
  const { default: api } = await import('@forge/api');
  const response = await api.asUser().requestTeamworkGraph(query, variables);
  // Read as text, not JSON: a GraphQL error body is more useful as the raw string than as a
  // parsed object whose shape we are still learning.
  const body = await response.text();
  return { ok: response.ok === true, status: response.status ?? 0, body };
}
