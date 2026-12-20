// A failed read of GitHub or Bitbucket, in words a person can act on. A server-side failure (5xx) or a network error
// is the host's outage, not a setup problem, so the message says so and keeps the API path out of sight.
export function readFailure(host, error) {
  const text = String(error?.message ?? error ?? "");
  const status = Number(text.match(/^(?:GitHub|Bitbucket) (\d{3})\b/)?.[1]);
  if (status >= 500 || /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|network/i.test(text)) {
    return `${host} is not answering right now${status ? ` (error ${status})` : ""}. This is on ${host}'s side, so Done stays blocked until it is back: press Check again in a minute.`;
  }
  return `Could not check ${host}, so Done is blocked for now: ${text}`;
}
