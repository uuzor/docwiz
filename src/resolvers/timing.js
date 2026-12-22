/**
 * One log line per resolver call. Forge kills an invocation at 25 seconds with no clue which
 * function it was, and a resolver that dies that way looks to the user like a page that never
 * loads. Naming the slow one is the difference between a fix and a guess.
 */
export function timedResolvers(resolvers) {
  return Object.fromEntries(
    Object.entries(resolvers).map(([name, handler]) => [
      name,
      async (request) => {
        const startedAt = Date.now();
        try {
          const result = await handler(request);
          console.log(JSON.stringify({ component: 'resolver', name, ms: Date.now() - startedAt }));
          return result;
        } catch (error) {
          console.error(
            JSON.stringify({ component: 'resolver', name, ms: Date.now() - startedAt, error: error?.message ?? String(error) }),
          );
          throw error;
        }
      },
    ]),
  );
}
