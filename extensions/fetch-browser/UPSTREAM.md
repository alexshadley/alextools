# Upstream

This directory is a fork of the Playwright browser extension.

- Repository: https://github.com/microsoft/playwright
- Path: `packages/extension`
- Commit: `2cfa0bc6777a4b385a39d02c398738c850f03602` (2026-12-05)
- License: Apache-2.0 (see `LICENSE` and `NOTICE`)

The commit that adds this directory contains the upstream files unchanged, plus
`LICENSE`, `NOTICE` and this file. To see every local change:

```sh
git log --oneline -- extensions/fetch-browser
git diff <import-commit> -- extensions/fetch-browser
```

To pull in upstream changes, diff `packages/extension` between the commit above
and a newer upstream commit, then apply that patch here:

```sh
git -C <playwright-checkout> diff <old>..<new> --relative=packages/extension > upstream.patch
git apply --directory=extensions/fetch-browser -3 upstream.patch
```

Then update the commit above.

## Local changes

- `src/fetchServer.ts` keeps the extension connected to the Fetch server (`/fetch/browser/connect`),
  authenticated by a pairing token sent as a WebSocket subprotocol. It reconnects with backoff, pings
  every 20 seconds, and uses a `chrome.alarms` alarm to restart after Chrome stops the service worker.
- The Fetch session owns a blue "Fetch" tab group and opens its tabs in the background. On reconnect it
  takes back the free group with that title (`ConnectionBroker.connectServer`).
- Pages on alextools.io or a local dev server can pair the extension (`externally_connectable`).
- `Fetch.listTabs` (in `ClientSession`) lists the client's tabs with their CDP sessions, so the server
  keeps no state between tool calls.
- `cdpPolicy.ts` also refuses `Storage.getCookies` and `Network.getAllCookies`.
- The manifest has a new name and no `key`, so the extension ID does not collide with Playwright's.
  The manage page shows the Fetch connection instead of Playwright's token.
