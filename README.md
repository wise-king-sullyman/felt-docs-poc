# felt-docs-poc

POC for the v2 felt-docs architecture: **one component (Tabs) documented three ways** — PatternFly HTML/CSS, PatternFly React, and Red Hat Design System web components.

Each producer is a **standalone package** that owns its pinning, syncing, and artifact. Producers **register** with the **central API** (control plane, API-key protected); the central API **pulls and merges** their artifacts **on every start** — restarting it is the rebuild. A fully static Astro site consumes the central API at build time.

Source issue: FELT-123 (spike; parent FELT-112).

```
                 ┌───────────────────────── @felt/api (framework) ─────────────────────────┐
                 │  app conventions · API-key auth · producer server factory · clients     │
                 └──────────────┬──────────────────────────────────┬──────────────────────┘
                                │ consumed by                      │ consumed by
              ┌─────────────────┼─────────────────┐                │
              ▼                 ▼                 ▼                ▼
      producer-core      producer-react     producer-rhds    @felt/central-api (Worker)
      (own pin/sync/     (own pin/sync/    (own pin/sync/    · POST /api/registry (api-key)
       produce/serve,     …                 …                · GET  /api/registry
       self-registers)                                      · bootstrap on every start:
                                                             pull → validate → merge → serve
                                                             (restart = rebuild)
                                                                        │
                                                                        ▼
                                                             site build (Astro SSG, fetch-only)
```

## Quick start

```sh
npm install
npm run build       # full chain (see below)
npm test            # contract + central-api tests (vitest)
```

Upstream sources are **vendored** into each producer's `sources/` directory at the pinned commits recorded in each `producer.config.json` — there is no sync step; a fresh clone works offline. Moving a pin means re-vendoring deliberately.

The build chain (`scripts/build.mjs`):

1. Starts the three producers (each: produce → serve `dist/artifact.json` on its port → self-register, retrying until the central API is up)
2. Starts the central API — boot #1 pulls from the persisted registry (which points at the producer ports)
3. Waits until all three producers are registered
4. **Restarts the central API — the restart is the rebuild**; boot #2 pulls all three artifacts, merges, and writes the snapshot
5. Builds the site against the central API
6. Tears everything down

```sh
# local, deploy-like verification:
npm run dev:api     # central API under node on :8787, serving the last snapshot (no pulling)
npm run dev:site    # astro dev
npm run preview     # astro preview of packages/site/dist

# or run the central API as a real Worker:
npm run dev --workspace @felt/central-api   # wrangler dev (workerd) + local KV
```

## Repo layout

```
packages/
├── contract/            # shared zod schemas, types, formatVersion, merge logic
├── api/                 # @felt/api — the API framework (no endpoints of its own)
│   ├── .                # createBaseApp, jsonContent/jsonBody, API-key helpers
│   ├── ./client         # registerProducer(), fetchArtifact() (fetch-only)
│   └── ./node           # startProducerServer(), serveApp() (node-only)
├── central-api/         # @felt/central-api — the central API (Cloudflare Worker)
│   ├── src/app.ts       #   GET endpoints + POST/GET /api/registry
│   ├── src/bootstrap.ts #   pull → validate → merge (runs on every start)
│   ├── src/index.ts     #   workerd entry (bootstrap lazily on first request)
│   ├── src/node.ts      #   node entry (bootstrap at start + snapshot + serve)
│   └── src/artifacts.generated.json   # committed last-known-good bundle (seed)
├── producer-core/       # standalone: producer.config.json (pin + port),
├── producer-react/      #   sources/ (vendored upstream content, committed),
├── producer-rhds/       #   dist/artifact.json (generated), scripts: produce | start
└── site/                # Astro SSG (unchanged)
scripts/build.mjs        # the chain described above
```

## Producers

Each producer package owns everything about itself:

| Package | Vendored source (pin in its own `producer.config.json`) | Port | Output |
|---|---|---|---|
| `producer-core` | `patternfly/patternfly@4ac0c6ad` | 8791 | MDX body, 3 pre-rendered hbs demos, 7 usage tables |
| `producer-react` | `patternfly/patternfly-react@5276afd0` | 8792 | MDX body, 3 curated demo components, react-docgen props |
| `producer-rhds` | `RedHat-UX/red-hat-design-system@5c2e8bd` | 8793 | MDX body (rh-alert → admonition), 2 inlined pattern demos |

```sh
npm run produce --workspace @felt/producer-core  # validate + write dist/artifact.json
npm run start --workspace @felt/producer-core    # produce → serve it → self-register with the central API
```

Producers depend only on `@felt/contract` (schemas) and `@felt/api` (framework). They could be split into separate repos without touching the central API or each other; their sync and markdown-parsing helpers are deliberately duplicated per package to keep them self-contained.

## Central API

- **Registration** (`POST /api/registry`, `x-api-key` vs `FELT_INGEST_KEY`): producers register `{ id, url }` — existence only, no data. Re-registering updates the URL (acts as a heartbeat). Registrations persist (KV under workerd, `.registry.json` under node) and **take effect at the next start**.
- **Bootstrap on every start** (the rebuild): load the registry → fetch each producer's artifact → validate against the contract → merge in deterministic producer-id order → store and serve. Restarts re-run it; there is no rebuild endpoint.
  - Lenient by default: unreachable/invalid producers are logged and skipped.
  - `FELT_STRICT_BUILD=1` (the chain sets it when `CI=true`): any producer failure aborts the boot (node exits non-zero).
  - Zero successful producers always fails.
  - `FELT_BOOTSTRAP_PULL=false`: serve the stored/snapshot bundle without pulling (used by `npm run dev:api`).
- The node entry writes the merged bundle to `src/artifacts.generated.json` — the committed **last-known-good seed** the Worker bundles (served when KV is empty or bootstrap fails) and the test fixture.
- Public GET endpoints (unchanged shapes): `/api`, `/api/versions`, `/api/openapi.json` (OpenAPI 3.1), `/api/{version}`, `.../{section}`, `.../{section}/{page}`, `.../{page}/{tab}`, `.../{page}/props?component=`, `.../{page}/examples/{id}`, `/api/{version}/component-index.json`.

## Site (Astro SSG, `packages/site`)

Unchanged from the first iteration: static output; build-time fetch only via `API_BASE_URL`; remote MDX (`@mdx-js/mdx` evaluate → React runtime → static markup); React `client:visible` islands for the curated demos; `set:html` for PF core and RHDS demos; structured tables/props. See git history / the decisions below.

## Decisions & deviations worth knowing

- **Sources are vendored, not synced** — each producer's `sources/` directory is committed content at the pinned commit (a fresh clone works offline and `git clean -xdf` is harmless). The earlier sync scripts were removed after they proved fragile (GitHub API rate limits on directory listings).
- **Restart is the rebuild** — the central API has no rebuild endpoint; its bootstrap runs on every start (lazily on first request under workerd, since Workers have no boot hook).
- **Registration is control-plane only** — producers POST their existence, never their data; the central API pulls at start.
- **Producers self-register when their server starts**, with retry, so they may come up before the central API does.
- **Merge order is deterministic** (contract producer-id order), independent of registration order.
- The committed `artifacts.generated.json` seed keeps fresh clones, tests, and `wrangler dev` working without producers running.
- `.dev.vars` in central-api holds the local dev ingest key (`felt-dev-ingest-key`); a real deploy would use `wrangler secret put FELT_INGEST_KEY` and `wrangler kv namespace create` for the `DOCS` binding.
- Everything else carries over from the first iteration: RHDS demos bundled from the pinned npm package (esm.sh mis-serves `.css.js` lit modules), React 19, Astro 6 (Node 22.21), the `.css` loader shim for Astro's prerender, and minimal POC chrome.

## Acceptance criteria status

1. ✅ `/components/tabs` shows three tabs (HTML/React/WC) from three independent producer packages
2. ✅ Each tab has prose (MDX), ≥1 rendered example + code, structured tables/props where available
3. ✅ Site data comes exclusively from the central API at build time; `site/` never imports `sources/`
4. ✅ `/api/openapi.json` is valid OpenAPI 3.1; `formatVersion` enforced at bootstrap; merged endpoint returns 3 tabs
5. ✅ Fully static site output (islands only for interactivity), verified with `wrangler dev` (workerd) + `astro preview`; deploy commands documented, not executed
6. ✅ One command chain (`npm run build`) reproduces producers → registration → restart-pull → site

## Out of scope

Search, version manifests/snapshots (single `latest`), R2, MCP adapter, auth beyond the ingest API key, full content migration, design-system dogfooding of site chrome, per-repo preview sites.
