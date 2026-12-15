// Saves what was read about a merged pull request, so busy judging days and every panel view do not spend the
// shared GitHub or Bitbucket allowance reading the same merged diff again. Only what can never change is kept:
// the files, diff and commit credits of a merged pull request at its head commit (a new commit has a new key).
// CI results are read fresh every time, because CI can be re-run on the same commit; approvals are never kept.

// Forge storage keys allow letters, digits and : . _ - # only.
export const cacheKey = (host, repo, number, sha) => `prcache:v2:${host}:${repo}:${number}:${sha}`.replace(/[^A-Za-z0-9:._#-]/g, "_");

// Forge storage holds up to 240 KiB per value; a bigger diff is simply read again next time.
const MAX_CHARS = 200_000;
const TTL = { value: 30, unit: "DAYS" };

/**
 * A pull request's { files, diff, ai } from `cache` (get/set like Forge storage) when it is merged, else from
 * `load()`, then saved when merged; plus `checks` from `loadChecks()`, always fresh. With no cache, or when
 * storage fails, it just loads.
 */
export async function cachedDetails(cache, key, merged, load, loadChecks) {
  let fixed = cache && merged ? await cache.get(key).catch(() => undefined) : undefined;
  if (!fixed) {
    fixed = await load();
    if (cache && merged && JSON.stringify(fixed).length < MAX_CHARS) await cache.set(key, fixed, { ttl: TTL }).catch(() => {});
  }
  return { ...fixed, checks: await loadChecks() };
}
