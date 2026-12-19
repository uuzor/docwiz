/**
 * Confluence permission checks through Forge's Authorize API, with a user-identity fallback.
 *
 * The app indexes and analyses as the app identity, so its SQL store can hold findings for
 * pages a given reader cannot open. Every reader-facing path therefore re-checks the
 * current user's access before returning anything about that page (Architecture §10.7).
 *
 * The Authorize API is the cheap path and the one Forge documents, but in this app it fails at
 * runtime with "Authentication Required" — the service is reached without user credentials, so
 * every check threw and every finding was hidden behind a "restricted" answer. A thrown error
 * therefore falls through to asking Confluence directly, as the reader: a 200 on the page means
 * they can open it, and anything else (404 included, which is how API v2 hides unreadable pages)
 * means they cannot. Both paths fail closed; the fallback only ever confirms access the user
 * genuinely has, and it is one REST call per distinct document per invocation.
 */
export async function checkCanRead(documentId, { authorize = null, probe = null } = {}) {
  if (!documentId) return false;
  const id = String(documentId);

  const viaAuthorize = await askAuthorize(id, authorize);
  if (viaAuthorize !== null) return viaAuthorize;

  return askConfluence(id, probe);
}

/** `true`/`false` when the Authorize API answered, `null` when it could not be asked at all. */
async function askAuthorize(documentId, injected) {
  try {
    let authorizeFn = injected;
    if (!authorizeFn) {
      const api = await import('@forge/api');
      authorizeFn = api.authorize;
    }
    if (typeof authorizeFn !== 'function') return null;

    const canRead = await authorizeFn().onConfluenceContent(documentId).canRead();
    if (canRead === true || canRead === false) return canRead;
    return null;
  } catch (error) {
    // No page id or user content in the log line; just the failure reason.
    console.warn(`docwiz authorize() unavailable (${error?.message ?? error}); checking as the reader`);
    return null;
  }
}

async function askConfluence(documentId, injected) {
  try {
    const probeFn = injected ?? probeAsUser;
    return (await probeFn(documentId)) === true;
  } catch (error) {
    console.error(`docwiz authorization check failed: ${error?.message ?? error}`);
    return false;
  }
}

/** Can the current user open this page? API v2 answers 200 or 404, never a body to inspect. */
async function probeAsUser(documentId) {
  const { default: api, assumeTrustedRoute } = await import('@forge/api');
  const response = await api
    .asUser()
    .requestConfluence(assumeTrustedRoute(`/wiki/api/v2/pages/${encodeURIComponent(documentId)}`), {
      headers: { Accept: 'application/json' },
    });
  return response.ok === true;
}

/** The dependency the core use cases receive: documentId -> Promise<boolean>. */
export function canReadDocument(documentId) {
  return checkCanRead(documentId);
}

/**
 * Per-invocation permission checker: memoises document results and, if the Authorize API turns
 * out to be unavailable in this runtime, stops retrying it for every page in the same invocation
 * (the deployed logs showed twenty identical "Authentication Required" warnings in one
 * dashboard load) and uses the as-user probe directly. One resolver/action invocation gets its
 * own checker; nothing is cached across requests or users.
 */
export function createCanReadDocument({ authorize = null, probe = null } = {}) {
  const cache = new Map();
  let authorizeUnavailable = false;

  return async (documentId) => {
    if (!documentId) return false;
    const id = String(documentId);
    if (cache.has(id)) return cache.get(id);

    let allowed;
    if (!authorizeUnavailable) {
      try {
        let authorizeFn = authorize;
        if (!authorizeFn) {
          const api = await import('@forge/api');
          authorizeFn = api.authorize;
        }
        if (typeof authorizeFn !== 'function') {
          authorizeUnavailable = true;
        } else {
          const canRead = await authorizeFn().onConfluenceContent(id).canRead();
          if (canRead === true || canRead === false) {
            allowed = canRead;
          } else {
            authorizeUnavailable = true;
            console.warn('docwiz authorize() unavailable; using the reader probe for this invocation');
          }
        }
      } catch (error) {
        authorizeUnavailable = true;
        console.warn(
          `docwiz authorize() unavailable (${error?.message ?? error}); using the reader probe for this invocation`,
        );
      }
    }

    if (allowed === undefined) {
      try {
        const probeFn = probe ?? probeAsUser;
        allowed = (await probeFn(id)) === true;
      } catch (error) {
        console.error(`docwiz authorization check failed: ${error?.message ?? error}`);
        allowed = false;
      }
    }

    cache.set(id, allowed);
    return allowed;
  };
}
