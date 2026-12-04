# Alextools

The GitHub repository is `alexshadley/alextools`. Orca worktree names identify local checkouts.

Alextools runs a JavaScript Cloudflare Worker with a React frontend. Use pnpm for local development and OpenTofu in `infra/` to deploy the Worker and its static assets. Production runs at `alextools.io`.

Alcohol Tracker persists data in browser localStorage. Use Cloudflare D1 for future server-side database features.
