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
