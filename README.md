# Aruna Portal

The Aruna Portal is the Vue/Vite frontend for Aruna v3. It can be run locally during development or published as a static release artifact for Aruna nodes to serve in portal artifact mode.

## Requirements

- Node.js 22.12 or newer (Node.js 24 is used in CI)
- npm
- An Aruna REST API when testing authenticated portal flows
- Bash, Git, GNU tar, and gzip when creating release assets

## Development

Install dependencies:

```bash
npm ci
```

Start the Vite development server:

```bash
npm run dev
```

The development server listens on `http://localhost:5173` and proxies same-origin `/api` calls to `http://127.0.0.1:3000` by default. Override the backend target when needed:

```bash
ARUNA_PROXY_TARGET=http://127.0.0.1:3000 npm run dev
```

The server binds to loopback by default. For container, LAN, or remote development, opt into a wider bind address:

```bash
ARUNA_DEV_HOST=0.0.0.0 npm run dev
```

To bypass the development proxy and call an API URL directly, set the Vite API base URL:

```bash
VITE_ARUNA_API_BASE_URL=https://node.example.org/api/v1 npm run dev
```

### Without a backend

`npm run sim` runs the whole portal against a simulated realm. Nothing is proxied and no data leaves the machine:

```bash
npm run sim
```

- `http://127.0.0.1:5173/` is the web portal. Sign in with "Realm account" and choose an example person, such as a realm admin, a group admin or a read-only viewer.
- `http://desktop.localhost:5173/` is the same portal inside a simulated Aruna Desktop, with its own node, linked folders, transfers and local runs. The host name keeps its sign-in apart from the web portal's.
- `http://127.0.0.1:5173/__sim` is the tool page: reset the example data, change the realm's size, take a node offline, slow the answers down, or put the desktop into another state, from the first start to a needed update.

The example data comes from a seed (`ARUNA_SIM_SEED`, 1 by default) and changes last until a reset or a restart. The simulation lives in `sim/` and is never part of a build. `node sim/walk.mjs` and the `sim/*/walk.mjs` scripts drive the portal against it in headless Chrome, and `node sim/pictures.mjs` takes the pictures of the docs from it.

## Build

Run type checking and create a production build:

```bash
npm run build
```

Production builds do not use the Vite development proxy. By default the portal calls same-origin `/api/v1`, which is suitable when Aruna serves the portal and API from the same node. To embed a direct API URL into a standalone build:

```bash
VITE_ARUNA_API_BASE_URL=https://node.example.org/api/v1 npm run build
```

## Runtime configuration

The same build runs when a node serves it, when it is hosted on another origin, and inside Aruna Desktop. At startup the portal reads `/portal-config.json` from its own origin. Unknown fields are ignored and missing fields keep their defaults:

- `apiBaseUrl`: the REST base, either same-origin (`/api/v1`, the default) or absolute (`https://node.example.org/api/v1`). Every API request, download and event stream is built from it.
- `authCallbackOrigin`: the origin of the registered OIDC `redirect_uri`. Empty means the page's own origin.
- `features`, `terminology`, `registryUrl` and `login`: optional surfaces, the terminology gateway, the realm registry and the login choices.

A build-time `VITE_ARUNA_API_BASE_URL` wins over the served file. An API base the user picks in the portal is remembered in the browser and wins over both.

A desktop shell injects its context before the portal loads, as `window.__ARUNA_DESKTOP__`:

- `apiBaseUrl`: the API base the portal uses; `/api/v1` when absent.
- `authCallbackOrigin`: the loopback origin of the OIDC callback (RFC 8252).
- `realmUrl`: the realm the device remembers.
- `revision`: a number that grows with each change; only a later context replaces the one in use.
- `features`: boolean flags, such as `desktop`, `systemBrowserAuth` and `embeddedAuth`.
- `bridge`: `{ invoke, version }` for native calls.

A malformed context is ignored, and the portal then behaves as it does on the web. The native side of this contract lives in Aruna Desktop's `src/bridge.rs`.

Preview the production build locally:

```bash
npm run preview
```

## Release Assets

Create the same release assets locally that GitHub Actions publishes:

```bash
npm run release:assets
```

To publish an artifact that calls a direct API URL instead of same-origin `/api/v1`:

```bash
PORTAL_API_BASE_URL=https://node.example.org/api/v1 npm run release:assets
```

This command creates:

- `aruna-portal-dist.tar.gz`: static portal files at archive root, including `index.html`, `assets/`, `brand/`, and `portal-manifest.json`
- `aruna-portal-dist.tar.gz.sha256`: SHA-256 checksum for the tarball
- `portal-manifest.json`: release metadata, including the tarball SHA-256, exposed through Aruna `/api/v1/system/info` in the `portal` field

The standalone release manifest contains the portal name, package version, source git commit/ref, build time, source repository reference, and `artifact_sha256`. The copy inside the tarball omits `artifact_sha256` because the tarball checksum cannot be embedded inside the archive without making the checksum self-referential.

## GitHub Actions

Pull requests and pushes to the branches listed in `.github/workflows/portal-ci.yml` install the committed npm lockfile with `npm ci`, then run `npm test` and `npm run build`. They then render the built portal in a headless Chromium under the content security policy an Aruna node sends and fail on any violation (`node e2e/csp.mjs`; set `CHROME_PATH` to use a local browser).

Publish release assets with `.github/workflows/portal-release.yml`:

1. Open the `portal-release` workflow in GitHub Actions.
2. Run it manually with an existing git tag that contains the current release tooling, for example `v0.1.0-portal.2`.
3. Keep `prerelease` enabled for preview releases.
The workflow creates or updates a GitHub Release and uploads `aruna-portal-dist.tar.gz`, `aruna-portal-dist.tar.gz.sha256`, and `portal-manifest.json`. Canonical release artifacts use runtime `/portal-config.json` so they remain node-independent; direct-API builds are available only through the local command above. These stable release assets are intended to be pinned by Aruna server configuration for portal artifact mode.
