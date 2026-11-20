import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FORMAT_VERSION, slugify } from '@felt/contract';
import type { Artifact, Example, Tab } from '@felt/contract';
import { extractProps } from './docgen.ts';
import { parseBlocks, splitFrontmatter } from './parse.ts';

const DOCS_PATH = 'packages/react-core/src/components/Tabs/examples/Tabs.md';
const EXAMPLES_DIR = 'packages/react-core/src/components/Tabs/examples';

/** Curated demos the site renders as hydrated React islands. */
const CURATED_EXAMPLES = ['TabsDefault', 'TabsVertical', 'TabsDynamic'];

export interface ProducerOptions {
  sourcesDir: string;
  repo: string;
  commit: string;
  sourceUrl: string;
  upstreamVersion: string;
}

export async function produceReact(opts: ProducerOptions): Promise<Artifact> {
  const md = await readFile(join(opts.sourcesDir, DOCS_PATH), 'utf8');
  const { frontmatter, body: mdBody } = splitFrontmatter(md);

  const blocks = parseBlocks(mdBody);

  const examples: Example[] = [];
  const bodyLines: string[] = [];
  let currentHeading: { level: number; text: string; slug: string } | null = null;
  let pendingParas: string[] = [];
  let seenFirstHeading = false;
  let description: string | undefined;

  const flushParas = () => {
    for (const para of pendingParas) {
      bodyLines.push(para, '');
    }
    pendingParas = [];
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      flushParas();
      currentHeading = { level: block.level, text: block.text, slug: slugify(block.text) };
      seenFirstHeading = true;
      bodyLines.push(`${'#'.repeat(block.level)} ${block.text}`, '');
      continue;
    }
    if (block.type === 'para') {
      const joined = block.lines.join('\n');
      // Import preamble (before the first heading) cannot be evaluated by the
      // remote MDX runtime — the site maps components instead.
      if (!seenFirstHeading && block.lines.every((l) => l.startsWith('import '))) continue;
      pendingParas.push(joined);
      continue;
    }
    if (block.type === 'fence') {
      const fileRef = /^ts file="\.\/(.+?)\.tsx"$/.exec(block.info);
      if (!fileRef) {
        // e.g. the ```nolive router-link sample: keep as a code block.
        flushParas();
        bodyLines.push('```tsx', block.content, '```', '');
        continue;
      }
      const componentName = fileRef[1];
      const source = await readFile(join(opts.sourcesDir, EXAMPLES_DIR, `${componentName}.tsx`), 'utf8');
      if (CURATED_EXAMPLES.includes(componentName) && currentHeading) {
        examples.push({
          id: currentHeading.slug,
          name: currentHeading.text,
          lang: 'tsx',
          source,
          component: componentName,
        });
        // Curated sections keep their prose in the body; the interactive demo
        // and source render in the examples gallery.
        flushParas();
      } else {
        // Non-curated example: keep the code inline in the body.
        flushParas();
        bodyLines.push('```tsx', source.trimEnd(), '```', '');
      }
      continue;
    }
  }
  flushParas();

  if (!description) {
    const first = examples.find((e) => e.id === 'default-tabs');
    description = first?.description;
  }

  const propComponents = Array.isArray(frontmatter.propComponents)
    ? (frontmatter.propComponents as string[])
    : [];
  const props = extractProps(propComponents);

  const reactTab: Tab = {
    id: 'react',
    label: 'React',
    body: bodyLines.join('\n').trim(),
    examples,
    tables: {},
    props,
    metadata: { producerId: 'react' },
  };

  return {
    formatVersion: FORMAT_VERSION,
    producer: {
      id: 'react',
      package: opts.repo,
      version: opts.upstreamVersion,
      sourceCommit: opts.commit,
      sourceUrl: opts.sourceUrl,
    },
    docs: [
      {
        section: 'components',
        id: String(frontmatter.id ?? 'tabs').toLowerCase(),
        title: String(frontmatter.id ?? 'Tabs'),
        description,
        tabs: [reactTab],
      },
    ],
  };
}
