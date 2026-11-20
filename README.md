# felt-docs-poc

POC for the v2 felt-docs architecture: **one component (Tabs) documented three ways** — PatternFly HTML/CSS, PatternFly React, and Red Hat Design System web components — through pinned sources, three independent producers, a merged Hono API on Cloudflare Workers, and a fully static Astro site for Cloudflare Pages.

Source issue: FELT-123 (spike; parent FELT-112).

```
pinned sources ──▶ 3 producers ──▶ ingest (validate + merge) ──▶ Hono API (Workers) ──▶ Astro SSG (Pages)

  patternfly/patternfly ──▶ producer-core  ──┐
  patternfly/patternfly-react ─▶ producer-react ─┤├─ zod-validated JSON artifacts ─▶ merge by section+id / tab id
  RedHat-UX/red-hat-design-system ─▶ producer-rhds ─┘                            (html | react | wc)
```

## Quick start

```sh
npm install
npm run sync        # fetch pinned source files → sources/ (gitignored)
npm run build       # artifacts → ingest → serve API locally → build site (one command)
npm test            # contract + API tests (vitest)

# local verification (deploy-like):
npm run dev:api     # wrangler dev (workerd) on :8787
npm run preview     # astro preview of packages/site/dist on :4321
```

`npm run build` starts the Hono app in-process (via `@hono/node-server`) on `:8788` and builds the site against it, so the site's data comes **exclusively from the API at build time** (`API_BASE_URL`). For `astro dev`, run `node --import tsx scripts/dev-api.mjs` first.

Deploy (not executed in the POC; verified locally with `wrangler dev` + `astro preview`):

```sh
npm run deploy --workspace @felt/api   # wrangler deploy → Workers
npx wrangler pages deploy packages/site/dist   # → Pages
```

## Repo layout

```
sources.lock.json          # repo + commit + file paths per source (the pin)
scripts/sync-sources.mjs   # fetch pinned files → sources/ (gitignored; raw.githubusercontent.com)
scripts/build-artifacts.mjs# run 3 producers → data/artifacts/<producer>.json
scripts/ingest.mjs         # validate + merge → packages/api/src/artifacts.generated.json
scripts/build.mjs          # one-command chain: artifacts → ingest → API → site
scripts/dev-api.mjs        # node server for the API (astro dev / ad-hoc use)
packages/contract          # zod schemas, types, formatVersion, merge logic (+ tests)
packages/producer-core     # PF core: md → MDX, hbs → static HTML, tables → JSON
packages/producer-react    # PF React: md → MDX, curated demos, react-docgen props
packages/producer-rhds     # RHDS: flatten uxdot-pattern, inline demo HTML
packages/api               # Hono worker (+ generated artifacts module, OpenAPI, tests)
packages/site              # Astro SSG (tab switcher, MDX renderer, demo islands, tables)
data/artifacts/            # generated (gitignored)
```

## The three sources (pinned in `sources.lock.json`)

| Tab | Source | Pinned commit | Content |
|---|---|---|---|
| HTML | `patternfly/patternfly` | `4ac0c6ad` | `examples/Tabs.md` → MDX body, 3 pre-rendered hbs demos (Default, Box, Vertical), 7 usage tables |
| React | `patternfly/patternfly-react` | `5276afd0` | `examples/Tabs.md` → MDX body, 3 curated demo islands (TabsDefault/Vertical/Dynamic), react-docgen props for 7 components |
| Web Components | `RedHat-UX/red-hat-design-system` | `5c2e8bd` | `docs/patterns/tabs` → MDX body (rh-alert → admonition), 2 inlined pattern demos |

Matching published package versions are pinned in the site (`@patternfly/react-core@6.7.1-prerelease.1`, `@patternfly/patternfly@^6.7.0`, `@rhds/elements@5.0.0`) so demos render with the CSS/components of the same release train as the pinned commits.

## Artifact contract (v0)

Producers emit JSON validated by `packages/contract` (zod). `formatVersion: 1` is enforced at ingest; unknown versions are rejected.

```ts
{
  formatVersion: 1,
  producer: { id: 'core' | 'react' | 'rhds', package, version, sourceCommit, sourceUrl },
  docs: [{
    section: 'components' | 'patterns',
    id: 'tabs',
    title: 'Tabs',
    tabs: [{
      id: 'html' | 'react' | 'wc',        // merge key
      label: string,
      body: string,                        // MDX
      examples: [{ id, name, lang, source, renderedHtml?, component? }],
      tables: { [key]: { title, columns, rows } },
      props: [{ component, props: [{ name, type, description, ... }] }],
      metadata: { producerId, ... }        // producer-specific (e.g. CDN modules)
    }]
  }]
}
```

Ingest merges producer docs by `section + id`; tabs are the merge key. Conflicts are logged and last-wins.

## API (Hono on Workers, `packages/api`)

Read-only and stateless: the validated, merged bundle is baked in as a generated JSON module. CORS and cache headers enabled. OpenAPI 3.1 spec generated from zod via `@hono/zod-openapi`.

- `GET /api` · `GET /api/openapi.json`
- `GET /api/versions` → `["latest"]`
- `GET /api/{version}` → sections + pages + producer provenance
- `GET /api/{version}/{section}` → page listing
- `GET /api/{version}/{section}/{page}` → merged doc with all tabs
- `GET /api/{version}/{section}/{page}/{tab}` → tab detail
- `GET /api/{version}/{section}/{page}/props?component=Tabs` → props tables
- `GET /api/{version}/{section}/{page}/examples/{exampleId}` → example detail
- `GET /api/{version}/component-index.json` → cross-cutting index

Tests: `app.request()` route tests, contract validation, and the 3-producers → 3-tabs merge test.

## Site (Astro SSG, `packages/site`)

- Static output; build-time fetch only via `API_BASE_URL` — the site never imports `sources/`.
- **Remote MDX**: `lib/mdx.ts` compiles API body strings with `@mdx-js/mdx` (evaluate → React JSX runtime → `renderToStaticMarkup`). Components map provides `Admonition` (RHDS `rh-alert` transform).
- Demos: React `client:visible` islands (3 curated, adapted from the pinned TSX into `src/demos/`); PF core HTML via `set:html`; RHDS web components via `set:html` + bundled element registrations (`RhdsScripts.astro`).
- Props and usage tables render from structured JSON.
- Tab switcher: server-rendered panels + a small vanilla script.

## Decisions & deviations worth knowing

- **Producers may reformat freely** (sanctioned by the plan): PF hbs rendering uses the synced partials with minimal reimplementations of the upstream helpers (`pfv`, `ternary`, `inverse`, `unlessIfEquals`, `concat`); `pfIcon` renders a placeholder instead of inline SVG (not hit by the curated examples).
- **producer-react props** come from react-docgen-typescript over the published package's type declarations (exact pinned version), filtered to component-declared props (React intrinsic attribute parents dropped).
- **RHDS demos bundle from npm** instead of CDN: raw CDN files keep bare imports (lit/tslib) that browsers can't resolve, and esm.sh mis-serves the `@rhds/tokens` `.css.js` lit modules as raw CSS. This is the plan's sanctioned npm-bundle fallback; the pinned version matches the synced commit. Demo scripts in `renderedHtml` are stripped (they resolve bare specifiers only on the RHDS docs site); the verbatim source, scripts included, is displayed. The link-to-tab hash activation is re-implemented in `RhdsScripts.astro`.
- **React 19** across the repo (unified to avoid two React copies breaking MDX SSR); `@patternfly/react-core@6.7.1-prerelease.1` supports it.
- **Astro 6** (Astro 7 requires Node ≥ 22.23.4; the dev machine runs 22.21).
- **PF CSS** is loaded globally (`@patternfly/patternfly/patternfly.css`); POC chrome styles are scoped to site classes.
- The `css-shim.mjs` Node loader neutralizes `.css` imports during Astro's static generation (the prerender bundle natively imports PatternFly's react-styles wrappers).
- RHDS emits `section: 'components'` (not 'patterns') so all three producers merge onto `/components/tabs`, per the POC goal.

## Acceptance criteria status

1. ✅ `/components/tabs` shows three tabs (HTML/React/WC) from three independent producer artifacts
2. ✅ Each tab has prose (MDX), ≥1 rendered example + code, structured tables/props where available
3. ✅ Site data comes exclusively from the Hono API at build time; `site/` never imports `sources/`
4. ✅ `/api/openapi.json` is valid OpenAPI 3.1; `formatVersion` enforced at ingest; merged endpoint returns 3 tabs
5. ✅ Fully static site output (islands only for interactivity), verified with `wrangler dev` (workerd) + `astro preview`; deploy commands documented above but not executed
6. ✅ One command chain (`npm run build`) reproduces artifacts → ingest → API → site

## Out of scope

Search, version manifests/snapshots (single `latest`), R2/ingest-over-network, MCP adapter, auth, full content migration, design-system dogfooding of site chrome, per-repo preview sites.
