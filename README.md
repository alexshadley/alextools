# Alextools

A React frontend built with Vite and served by a JavaScript Cloudflare Worker at `alextools.io`. The Worker proxies Space Town under `/space-town` and streams the Windows launchers for `/space-roguelike` and `/dungeon-game`. Alcohol Tracker stores sessions and profiles in localStorage on the visitor's device and caches its UI for offline use. Future server-side data belongs in D1.

## Local development

Use Node 22.12+ and pnpm 10. Run `pnpm install --frozen-lockfile`, then `pnpm dev`. Wrangler builds and watches the app and serves both assets and backend routes. Run `pnpm lint` and `pnpm build` for static checks and a production build.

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

### Continuous deployment

`.github/workflows/ci.yml` lints and builds every push and pull request, and checks `tofu fmt` and `tofu validate`. Pull requests from this repository also run `tofu plan` in the `Plan` environment and post the plan to the job summary. Pushes to `main` apply in the `Production` environment, which only `main` can deploy to, then smoke-test `alextools.io`.

The repository variable `CLOUDFLARE_ACCOUNT_ID` holds the account ID. Each environment needs these secrets.

- `CLOUDFLARE_API_TOKEN`. `Production` needs the deploy permissions listed above. `Plan` needs only the read equivalents.
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Issue an R2 API token scoped to `alextools-tofu-state`. `Production` needs Object Read & Write. `Plan` needs Object Read only.

Vercel is the registrar for `alextools.io`. The assigned Cloudflare nameservers are `heather.ns.cloudflare.com` and `ned.ns.cloudflare.com`. OpenTofu uses the production zone ID by default.

The game proxy uses the DNS-only A record `releases.alextools.io` pointing to `143.198.244.74` so all three origin ports remain reachable.
