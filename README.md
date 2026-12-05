# Alextools

A React frontend built with Vite and served by a JavaScript Cloudflare Worker at `alextools.io`. The Worker proxies Space Town under `/space-town` and streams the Windows launchers for `/space-roguelike` and `/dungeon-game`. Alcohol Tracker stores sessions and profiles in localStorage on the visitor's device and caches its UI for offline use. Arborcade, a deckbuilding roguelike, runs entirely in the browser at `/arborcade` and saves the current run in localStorage. Fetch stores chats in D1 and runs durable Gmail-capable agents in Cloudflare Workflows.

## Local development

Use Node 22.12+ and pnpm 10. Run `pnpm install --frozen-lockfile`, then `pnpm dev`. Wrangler builds and watches the app and serves both assets and backend routes. Run `pnpm lint`, `pnpm test`, and `pnpm build` for checks and a production build.

## Fetch

Fetch stores one JSON array of conversation turns per chat in Cloudflare D1. Each message starts an independent Cloudflare Workflow instance. Model and Gmail tool calls are durable steps, streamed assistant updates are written directly to D1, and the UI can reconnect after a refresh or when switching chats. Runs are not tied to the browser or the original HTTP request. Gmail tools can search, read, and create drafts, but cannot send email. Inference uses DeepInfra's `deepseek-ai/DeepSeek-V4.1-Flash` model.

### Web tools

Fetch can search the web and read pages. `web_search` calls Cloudflare's Web Search API through the Worker's `AI` binding (`env.AI.websearch`), which routes each search through the account's `default` AI Gateway to Linkup (chosen over Cloudflare's default, Ceramic, for result quality). Searches are billed to AI Gateway credits at the search provider's list price, or to a provider key stored on that gateway under **Provider Keys**, so the gateway needs one or the other. `web_fetch` renders a page with Browser Run (formerly Browser Rendering) through the `BROWSER` binding's `markdown` quick action and returns the Markdown in 20,000-character windows. Browser Run bills browser time; Workers Paid includes 10 hours a month. Both bindings are set to `remote: true` in `wrangler.json`, so `pnpm dev` uses the real services and requires `wrangler login`. The system prompt tells the agent to treat web content as untrusted and not to put private information into URLs or queries.

### Automations

An automation (a scheduled job in the code and database) stores startup instructions, a five-field cron expression, an IANA time zone, and the model its runs use in D1. When Fetch creates an automation from a chat, the automation uses that chat's model unless the user asks for another. A Cron Trigger (`*/10 * * * *`, defined in `wrangler.json` and applied by OpenTofu) calls the Worker's `scheduled()` handler, which starts a normal chat for every job whose `next_run_at` is at or before the tick. Each occurrence is claimed by advancing `next_run_at` with a compare-and-set, and `scheduled_job_runs` has a `(job_id, scheduled_for)` primary key, so an occurrence starts at most one chat. Fetch can create jobs with its `schedule_job_create` tool. Automations can be edited, run immediately, archived (soft-deleted), and restored from the sidebar's **Automations** tab. To trigger the handler locally, run `pnpm exec wrangler dev --test-scheduled` and request `/__scheduled?cron=*/10+*+*+*+*`.

### Local setup

1. Copy `.dev.vars.example` to `.dev.vars`. Fill in the Google OAuth client values, `DEEPINFRA_API_KEY`, and allowed email, and generate a random `SESSION_SECRET` (for example, with `openssl rand -hex 32`). The Google OAuth client must allow `http://localhost:8787/fetch/callback` as a redirect URI. Orca copies ignored `.env.local` and `.dev.vars` files into new worktrees through `.worktreeinclude`.
2. Run `pnpm dev`. It first applies any pending checked-in migrations to Wrangler's local SQLite database (`pnpm db:migrate:local`), then starts Wrangler. Local D1 state persists under `.wrangler/state`. Wrangler uses this local database by default during `pnpm dev`; the production database ID in `wrangler.json` is used only by remote commands and OpenTofu. Wrangler emulates both Workflows and D1 locally, so real DeepInfra/Gmail agent runs work without Modal, a public callback, or a tunnel. After deployment, use `pnpm exec wrangler workflows instances describe fetch-agent latest` to inspect the latest deployed run.

### Production setup

OpenTofu owns the `alextools-fetch` D1 database and the `fetch-agent` Workflow binding. The Cloudflare deployment token needs **Account → D1 → Edit** and permissions to deploy Workers/Workflows. Add `DEEPINFRA_API_KEY` as a repository secret (or as a secret in both the `Plan` and `Production` environments). The existing `FETCH_SECRETS` OAuth/session JSON is unchanged. For a local OpenTofu run, set `TF_VAR_deepinfra_api_key` as well.

The production database ID is recorded in `wrangler.json` and matches the OpenTofu resource. CI runs `pnpm db:migrate:remote` on every deploy from `main`, before the new Worker goes live, so each migration must also work with the previously deployed code. Google refresh tokens are encrypted with `SESSION_SECRET` and stored only while a run is active, allowing long runs to refresh short-lived Gmail access tokens; they are cleared from the chat on completion or failure. Users with scheduled jobs also keep one encrypted refresh token in `google_credentials`, refreshed on sign-in and whenever a job is saved, because scheduled runs have no browser session.

## Cloudflare deployment

OpenTofu owns the Worker, its assets, the workers.dev endpoint, the production hostname, and the private R2 state bucket. Build the frontend before each plan. Use the Cloudflare account's existing workers.dev subdomain or register one in Workers & Pages during account setup.

Set the following environment variables locally in your shell or secret manager.

- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for the Cloudflare API. Grant the token Workers Scripts Edit and Workers R2 Storage Write for this account. For custom domain provisioning also grant Workers Routes Edit and DNS Edit on the alextools.io zone.
- `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for the R2 S3 API. Grant object read/write access to the state bucket.

Create the state bucket once, before initializing the remote backend. If it already exists in this account, reuse it. Issue bucket-scoped R2 keys after creating the bucket if needed.

```sh
pnpm exec wrangler r2 bucket create alextools-tofu-state
```

Initialize this checkout and adopt the bucket into state. Run the import only on first setup.

```sh
export TF_VAR_account_id="$CLOUDFLARE_ACCOUNT_ID"
export AWS_ENDPOINT_URL_S3="https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com"
pnpm build
tofu -chdir=infra init
tofu -chdir=infra import cloudflare_r2_bucket.state "$CLOUDFLARE_ACCOUNT_ID/alextools-tofu-state/default"
```

Deploy the built app with the same environment.

```sh
tofu -chdir=infra plan -out=release.tfplan
tofu -chdir=infra apply release.tfplan
```

### Logs

Workers Logs (`observability` in `wrangler.json`, applied by OpenTofu) stores the Worker's `console` output and uncaught exceptions for fetch, cron, and Workflow invocations. Query them under Workers & Pages → alextools → Logs, or from Claude Code via Cloudflare's Observability MCP server (`claude mcp add --transport http cloudflare-observability https://observability.mcp.cloudflare.com/mcp`). Use `pnpm exec wrangler tail` for a live stream.

### Continuous deployment

`.github/workflows/ci.yml` lints and builds every push and pull request, and checks `tofu fmt` and `tofu validate`. Pull requests from this repository also run `tofu plan` in the `Plan` environment and post the plan to the job summary. Pushes to `main` apply in the `Production` environment, which only `main` can deploy to, then smoke-test `alextools.io`.

The repository variable `CLOUDFLARE_ACCOUNT_ID` holds the account ID. Each environment needs these secrets.

- `CLOUDFLARE_API_TOKEN`. `Production` needs the deploy permissions listed above. `Plan` needs only the read equivalents.
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Issue an R2 API token scoped to `alextools-tofu-state`. `Production` needs Object Read & Write. `Plan` needs Object Read only.

Vercel is the registrar for `alextools.io`. The assigned Cloudflare nameservers are `heather.ns.cloudflare.com` and `ned.ns.cloudflare.com`. OpenTofu uses the production zone ID by default.

The game proxy uses the DNS-only A record `releases.alextools.io` pointing to `143.198.244.74` so all three origin ports remain reachable.
