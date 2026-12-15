// Review required when tests change: in the projects an admin lists, a pull request that changes a test needs an
// approval from someone other than its author before Done. The check finds a weakened test; a person reading the
// test diff is the second pair of eyes. Who approved is written on the receipt.
import { parseProjectList, inProjects } from "./warnmode.js";

/** GitHub reviews (oldest first) → logins whose latest approving-or-blocking review approves; a later comment keeps it. */
export function approversOf(reviews, author) {
  const last = new Map();
  for (const r of reviews ?? []) {
    const who = r.user?.login;
    if (!who || who === author || r.state === "COMMENTED" || r.state === "PENDING") continue;
    last.set(who, r.state);
  }
  return [...last].filter(([, state]) => state === "APPROVED").map(([who]) => who);
}

/** A Bitbucket pull request → names of the participants who approved it, author left out. */
export const bitbucketApprovers = (pr) =>
  (pr?.participants ?? []).filter((p) => p.approved && p.user?.uuid !== pr.author?.uuid).map((p) => p.user?.display_name ?? p.user?.nickname).filter(Boolean);

export const parseReviewProjects = (text) => parseProjectList(text, "Review required");
export const reviewRequiredFor = (key, projects) => inProjects(key, projects);
