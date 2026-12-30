# Contributing

```sh
pnpm install --frozen-lockfile
pnpm check && pnpm test && pnpm build
pnpm ci:extra
```

Node 26 and pnpm (see `mise.toml`). One change per pull request, with a Conventional Commits title.

## Plate gate

```sh
pnpm build
node scripts/check-plate.mjs params
```

Stages: `cut`, `all`, `labels`, `letters`, `broken`, `params`; `letters`, `broken` and `params` each include the stage before them.

The synthetic cases run on any checkout. The checks on real logos need a corpus of third-party logos, which is not versioned: collect the files yourself under these names, in `.ralph-input/` or in the folder given by `LOGOKIT_CORPUS`.

| Files | Expected |
| --- | --- |
| `examen.png` (every stage) | a label whose text is cut out in `white` |
| `coca-cola.png`, `aws-athena.svg`, `aws-config.svg`, `google-calendar.svg`, `jetbrains.svg`, `teamcity.svg`, `pandacss.svg` | has a label |
| `kapiert.png`, `pharmnet.png`, `fox.jpg`, `mascot.jpg`, `myvimu.png`, `spa.png`, `cloudstack.svg`, `octodns.svg`, `qwik.svg`, `breezecourier.png` | has no label |
| `gameru.png`, `huggies.png`, `spacial.png`, `storebot.png`, `codearsenal.png` (shaded raster labels) | no noplate files |
| `vonzipper.png` | `color-light` readable on white |

```sh
LOGOKIT_CORPUS=/path/to/logos node scripts/check-plate.mjs params
```

A missing file is printed as `SKIP` and counted in the last line. With `LOGOKIT_CORPUS` set, a missing file is a failure.
