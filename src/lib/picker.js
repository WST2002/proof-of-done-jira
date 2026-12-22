// Project picker order: typing a key puts that exact project first, then keys that start with it, then the rest.
const rank = (p, q) => {
  const key = p.key.toUpperCase();
  if (!q) return 0;
  if (key === q) return 0;
  if (key.startsWith(q)) return 1;
  if (p.name.toUpperCase().startsWith(q)) return 2;
  return 3;
};

/** Projects ordered for what the admin has typed so far (stable within each rank). */
export function orderProjects(projects, typed) {
  const q = String(typed ?? "").trim().toUpperCase();
  return projects
    .map((p, i) => ({ p, i, r: rank(p, q) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ p }) => p);
}
