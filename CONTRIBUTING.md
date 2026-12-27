# Contributing

```sh
pnpm install --frozen-lockfile
pnpm check && pnpm test && pnpm build
node scripts/check-kit.selftest.mjs
node scripts/e2e-kit.mjs
```

Node 26 and pnpm (see `mise.toml`). One change per pull request, with a Conventional Commits title.
