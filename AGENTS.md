# Alextools

The GitHub repository is `alexshadley/alextools`. Orca worktree names identify local checkouts.

Alextools runs a JavaScript Cloudflare Worker with a React frontend. Use pnpm for local development and OpenTofu in `infra/` to deploy the Worker and its static assets. Production runs at `alextools.io`.

Alcohol Tracker persists data in browser localStorage. Use Cloudflare D1 for future server-side database features.

`extensions/fetch-browser` is a fork of the Playwright browser extension, which will let Fetch drive the user's Chrome. Build it with `pnpm build:extension` and load `extensions/fetch-browser/dist` as an unpacked extension. `extensions/fetch-browser/UPSTREAM.md` records the upstream commit.

After any UI change, take a screenshot of the changed UI and show it to the user. Fetch needs a Google login, so for Fetch screenshots run `npx vite` and use Playwright to mock `/fetch/api/*` responses and inject a `fetch-user` meta tag.
