import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FORMAT_VERSION, slugify } from '@felt/contract';
import type { Artifact, Example, Tab } from '@felt/contract';

const INDEX_PATH = 'docs/patterns/tabs/index.md';
const EXAMPLES_PATH = 'docs/patterns/tabs/examples.md';

/** Minimal YAML-subset frontmatter parser (scalars, "- item" lists). */
function splitFrontmatter(md: string): { frontmatter: Record<string, string | string[]>; body: string } {
  if (!md.startsWith('---\n')) return { frontmatter: {}, body: md };
  const end = md.indexOf('\n---', 4);
  if (end === -1) return { frontmatter: {}, body: md };
  const fmText = md.slice(4, end);
  const body = md.slice(end + 4).replace(/^\r?\n/, '');
  const frontmatter: Record<string, string | string[]> = {};
  for (const line of fmText.split('\n')) {
    const match = /^([a-zA-Z][\w-]*):\s*(.*)$/.exec(line);
    if (match && match[2].trim() !== '') frontmatter[match[1]] = match[2].trim();
  }
  return { frontmatter, body };
}

function dedent(text: string): string {
  const lines = text.split('\n');
  const indents = lines.filter((l) => l.trim() !== '').map((l) => l.match(/^\s*/)![0].length);
  const min = Math.min(...indents, 0);
  return lines
    .map((l) => l.slice(min))
    .join('\n')
    .trim();
}

export interface ProducerOptions {
  sourcesDir: string;
  repo: string;
  commit: string;
  sourceUrl: string;
  upstreamVersion: string;
}

export async function produceRhds(opts: ProducerOptions): Promise<Artifact> {
  const indexMd = await readFile(join(opts.sourcesDir, INDEX_PATH), 'utf8');
  const examplesMd = await readFile(join(opts.sourcesDir, EXAMPLES_PATH), 'utf8');
  const { frontmatter: indexFm, body: indexBody } = splitFrontmatter(indexMd);
  const { body: examplesBody } = splitFrontmatter(examplesMd);

  // --- index.md: pull required module imports out of the helmet script ----
  let overview = indexBody;
  const cdnModules: string[] = [];
  const helmet = /<script type="module" data-helmet>([\s\S]*?)<\/script>/.exec(indexBody);
  if (helmet) {
    overview = overview.replace(helmet[0], '').trim();
    for (const m of helmet[1].matchAll(/import\s+'([^']+)'/g)) cdnModules.push(m[1]);
  }

  // --- examples.md: inline uxdot-pattern blocks as example entries ---------
  const examples: Example[] = [];
  let remaining = examplesBody;
  for (const m of examplesBody.matchAll(/<uxdot-pattern src="([^"]+)">([\s\S]*?)<\/uxdot-pattern>/g)) {
    const [, src, inner] = m;
    remaining = remaining.replace(m[0], '');
    const name = /<h2 slot="heading">([\s\S]*?)<\/h2>/.exec(inner)?.[1]?.trim() ?? slugify(src);
    const description = dedent(/<p>([\s\S]*?)<\/p>/.exec(inner)?.[1] ?? '');
    // src is relative to docs/patterns/tabs/
    const patternPath = join(opts.sourcesDir, 'docs/patterns/tabs', src.replace('./', ''));
    const html = (await readFile(patternPath, 'utf8')).trim();
    // renderedHtml drops the demo scripts: their bare '@rhds/elements/...'
    // imports only resolve on the RHDS docs site, and the site registers the
    // elements itself (bundled from the pinned npm package). The verbatim
    // source, scripts included, stays in `source`.
    const renderedHtml = html.replace(/<script type="module">[\s\S]*?<\/script>/g, '').trim();
    examples.push({
      id: slugify(name),
      name,
      description: description || undefined,
      lang: 'html',
      source: html,
      // Web component demos render themselves once the elements load.
      renderedHtml,
    });
  }

  // Drop page-level demo glue scripts: the link-to-tab activator targets the
  // uxdot-pattern shadow root, which does not exist on our site. The demo
  // files' own inline scripts (document-scoped) are kept in renderedHtml.
  remaining = remaining.replace(/<script type="module">[\s\S]*?<\/script>/g, '').trim();

  // --- rh-alert → Admonition, rewrite site-relative links ------------------
  let admonitions = remaining;
  admonitions = admonitions.replace(/<rh-alert([^>]*)>([\s\S]*?)<\/rh-alert>/g, (_m, attrs: string, inner: string) => {
    const state = /state="([^"]+)"/.exec(attrs)?.[1] ?? 'info';
    return `<Admonition type="${state}">${dedent(inner)}</Admonition>`;
  });
  admonitions = admonitions.replace(/href="\//g, 'href="https://ux.redhat.com/');

  const body = ['## Overview', '', overview.trim(), '', admonitions.trim(), ''].join('\n').trim();

  const wcTab: Tab = {
    id: 'wc',
    label: 'Web Components',
    blocks: [
      { type: 'mdx', body },
      ...examples.map((example) => ({ type: 'example' as const, exampleId: example.id })),
    ],
    examples,
    tables: {},
    props: [],
    metadata: {
      producerId: 'rhds',
      // The site uses these to load the web components the demos rely on.
      // esm.sh (not raw CDN files) so bare imports inside the element modules
      // (lit, tslib, ...) are resolved — required by the inlined demo scripts.
      cdnModules,
      cdnBaseUrl: `https://esm.sh/@rhds/elements@${opts.upstreamVersion}/`,
    },
  };

  const description = overview.split('\n')[0] || undefined;

  return {
    formatVersion: FORMAT_VERSION,
    producer: {
      id: 'rhds',
      package: opts.repo,
      version: opts.upstreamVersion,
      sourceCommit: opts.commit,
      sourceUrl: opts.sourceUrl,
    },
    docs: [
      {
        // The source calls this a pattern; the POC merges all three producers
        // onto /components/tabs, so it is emitted under the components section.
        section: 'components',
        id: 'tabs',
        title: String(indexFm.heading ?? indexFm.sidenavTitle ?? 'Tabs'),
        description,
        tabs: [wcTab],
      },
    ],
  };
}
