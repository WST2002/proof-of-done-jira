// Tests that read real pull requests. Without a token GitHub allows 60 requests an hour per IP: when they are used up,
// the test is skipped with that reason, because a failure would look like a broken app.
import { test } from "node:test";

export const githubTest = (name, fn) =>
  test(name, async (t) => {
    try {
      await fn(t);
    } catch (e) {
      if (process.env.GITHUB_TOKEN) throw e;
      const { resources } = await (await fetch("https://api.github.com/rate_limit")).json();
      if (resources.core.remaining > 0) throw e;
      t.skip("GitHub's 60 requests an hour without a token are used up: set GITHUB_TOKEN to run it");
    }
  });
