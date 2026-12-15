// Saves what was read about a finished pull request, so busy judging days and every panel view do not spend
// the shared GitHub or Bitbucket allowance reading the same merged diff again. Only a pull request that is
// merged with every CI check finished and passed is kept: its files, diff and CI at that commit can no longer
// change. Anything open, running or failed is read fresh each time. Approvals are never kept here.

// Forge storage keys allow letters, digits and : . _ - # only.
export const cacheKey = (host, repo, number, sha) => `prcache:v1:${host}:${repo}:${number}:${sha}`.replace(/[^A-Za-z0-9:._#-]/g, "_");

/** Whether a pull request's details may be kept: merged, at least one check, every check finished and green. */
export const cacheable = (pr) =>
  Boolean(pr.merged) &&
  pr.checks.length > 0 &&
  pr.checks.every((c) => c.status === "completed" && ["success", "skipped", "neutral"].includes(c.conclusion)) &&
  pr.checks.some((c) => c.conclusion === "success");

// Forge storage holds up to 240 KiB per value; a bigger diff is simply read again next time.
const MAX_CHARS = 200_000;
const TTL = { value: 30, unit: "DAYS" };

/**
 * The details of a pull request from `cache` (get/set like Forge storage), or from `load()` and then saved
 * when `cacheable`. With no cache, or when storage fails, it just loads.
 */
export async function cachedDetails(cache, key, merged, load) {
  if (cache && merged) {
    const hit = await cache.get(key).catch(() => undefined);
    if (hit) return hit;
  }
  const details = await load();
  if (cache && cacheable({ merged, checks: details.checks }) && JSON.stringify(details).length < MAX_CHARS) await cache.set(key, details, { ttl: TTL }).catch(() => {});
  return details;
}
