# Alextools

The GitHub repository is `alexshadley/alextools`. Orca worktree names identify local checkouts.

Alextools runs a JavaScript Cloudflare Worker with a React frontend. Use pnpm for local development and OpenTofu in `infra/` to deploy the Worker and its static assets. Production runs at `alextools.io`.

Alcohol Tracker persists data in browser localStorage. Use Cloudflare D1 for future server-side database features.

`extensions/fetch-browser` is a fork of the Playwright browser extension that lets Fetch drive the user's Chrome. Build it with `pnpm build:extension`, load `extensions/fetch-browser/dist` as an unpacked extension, and click its toolbar icon to pair it. The extension connects to the `FetchBrowser` Durable Object (`worker/fetch-browser-object.js`), and the agent's `browser_*` tools (`worker/fetch-browser-tools.js`) send CDP commands through it. `extensions/fetch-browser/UPSTREAM.md` records the upstream commit and the local changes. Fetch never makes a click that acts for the user (sending, saving, changing a setting): it calls `browser_propose_action`, which stores the click with a screenshot in `browser_actions` (`worker/fetch-actions.js`), and the user approves it from the drafts pane.

After any UI change, take a screenshot of the changed UI and show it to the user. Fetch needs a Google login, so for Fetch screenshots run `npx vite` and use Playwright to mock `/fetch/api/*` responses and inject a `fetch-user` meta tag.
