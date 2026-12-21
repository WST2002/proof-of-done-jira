// What the Done trigger leaves on a work item: an audit receipt, a warning note, or nothing for a project
// Proof of Done does not check (the trigger runs for every work item on the site).
export function afterDone(v) {
  if (v.done) return "receipt";
  return v.repo ? "note" : null;
}

/** Claims one move to Done for one event. Jira can send two update events for a single move a moment apart; both
 *  would read "no receipt yet" and both would comment. Storage refuses the second claim while the first one lives,
 *  so only one event comments. Returns false when another event holds the claim. */
export async function claimMove(store, key, seconds = 60) {
  const claim = `move:${key}`;
  try {
    await store.set(claim, { at: new Date().toISOString() }, { keyPolicy: "FAIL_IF_EXISTS", ttl: { value: seconds, unit: "SECONDS" } });
    return true;
  } catch (e) {
    if (await store.get(claim)) return false;
    throw e;
  }
}
