/** A scripted LlmPort: same interface as the real adapters, no network, fully deterministic. */
export function fakeLlm(responses) {
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  const requests = [];

  return {
    requests,
    async complete(request) {
      requests.push(request);
      const next = queue.length > 1 ? queue.shift() : queue[0];

      if (next instanceof Error) throw next;
      if (typeof next === 'function') return next(request);

      return {
        text: typeof next === 'string' ? next : JSON.stringify(next),
        usage: { tokensIn: 0, tokensOut: 0 },
        model: request.model ?? 'fake',
        stopReason: 'stop',
      };
    },
  };
}
