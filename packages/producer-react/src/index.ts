import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FORMAT_VERSION, slugify } from '@felt/contract';
import type { Artifact, Example, Tab, TabBlock } from '@felt/contract';
import { extractProps } from './docgen.ts';
import { parseBlocks, splitFrontmatter } from './parse.ts';

const DOCS_PATH = 'packages/react-core/src/components/Tabs/examples/Tabs.md';
const EXAMPLES_DIR = 'packages/react-core/src/components/Tabs/examples';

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

  const parsed = parseBlocks(mdBody);

  const examples: Example[] = [];
  const blocks: TabBlock[] = [];
  let bodyLines: string[] = [];
  let seenFirstHeading = false;
  let description: string | undefined;

  /** Close the current MDX block (if any) and start a new one after. */
  const flushBody = () => {
    const body = bodyLines.join('\n').trim();
    if (body) blocks.push({ type: 'mdx', body });
    bodyLines = [];
  };

  /**
   * Sections are deferred until their content is known: a section whose
   * fence becomes an example commits its prose as that example's description
   * (heading dropped — the example carries the name); any other section
   * commits to the MDX block stream.
   */
  interface PendingSection {
    heading: { level: number; text: string; slug: string } | null;
    paras: string[];
    extra: string[];
    hasExample: boolean;
  }
  let section: PendingSection | null = null;
  const openSection = (): PendingSection =>
    (section ??= { heading: null, paras: [], extra: [], hasExample: false });

  const commitSection = () => {
    if (!section) return;
    if (!section.hasExample) {
      if (section.heading) bodyLines.push(`${'#'.repeat(section.heading.level)} ${section.heading.text}`, '');
      for (const para of section.paras) bodyLines.push(para, '');
      for (const extra of section.extra) bodyLines.push(extra, '');
    }
    section = null;
  };

  for (const token of parsed) {
    if (token.type === 'heading') {
      commitSection();
      seenFirstHeading = true;
      openSection().heading = { level: token.level, text: token.text, slug: slugify(token.text) };
      continue;
    }
    if (token.type === 'para') {
      const joined = token.lines.join('\n');
      // Import preamble (before the first heading) cannot be evaluated by the
      // remote MDX runtime — the site maps components instead.
      if (!seenFirstHeading && token.lines.every((l) => l.startsWith('import '))) continue;
      openSection().paras.push(joined);
      continue;
    }
    if (token.type === 'fence') {
      const fileRef = /^ts file="\.\/(.+?)\.tsx"$/.exec(token.info);
      if (!fileRef) {
        // e.g. the ```nolive router-link sample: keep as a code block.
        openSection().extra.push('```tsx', token.content, '```', '');
        continue;
      }
      const componentName = fileRef[1];
      const source = await readFile(join(opts.sourcesDir, EXAMPLES_DIR, `${componentName}.tsx`), 'utf8');
      const current = openSection();
      if (current.heading) {
        // Every example becomes a structured entry referenced in document
        // order — description above, demo below, interleaved. Each carries a
        // `component` name (the example file's export); the site vendors the
        // demo components and renders them as hydrated islands.
        current.hasExample = true;
        examples.push({
          id: current.heading.slug,
          name: current.heading.text,
          description: current.paras.length > 0 ? current.paras.join('\n\n') : undefined,
          lang: 'tsx',
          source,
          component: componentName,
        });
        flushBody();
        blocks.push({ type: 'example', exampleId: current.heading.slug });
      } else {
        // Fence before any heading (defensive): keep inline in the body.
        current.extra.push('```tsx', source.trimEnd(), '```', '');
      }
      continue;
    }
  }
  commitSection();
  flushBody();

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
    blocks,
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
