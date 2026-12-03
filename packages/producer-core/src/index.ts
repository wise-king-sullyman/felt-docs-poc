import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FORMAT_VERSION, slugify } from '@felt/contract';
import type { Artifact, Example, Table, Tab, TabBlock } from '@felt/contract';
import { createTabsRenderer } from './render-hbs.ts';

const DOCS_PATH = 'src/patternfly/components/Tabs/examples/Tabs.md';
const PARTIALS_DIR = 'src/patternfly/components/Tabs';

/** Example headings selected for pre-rendered static HTML demos. */
const RENDERED_EXAMPLES = new Set(['default-tabs-example', 'box-tabs-example', 'vertical-tabs-example']);

export interface ProducerOptions {
  sourcesDir: string;
  repo: string;
  commit: string;
  sourceUrl: string;
  upstreamVersion: string;
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'fence'; info: string; content: string }
  | { type: 'table'; lines: string[] }
  | { type: 'para'; lines: string[] };

interface Section {
  heading: { level: number; text: string; slug: string } | null;
  blocks: Block[];
}

/** Minimal YAML-subset frontmatter parser (scalars, "- item" lists, flow arrays). */
export function splitFrontmatter(md: string): { frontmatter: Record<string, string | string[]>; body: string } {
  if (!md.startsWith('---\n')) return { frontmatter: {}, body: md };
  const end = md.indexOf('\n---', 4);
  if (end === -1) return { frontmatter: {}, body: md };
  const fmText = md.slice(4, end);
  const body = md.slice(end + 4).replace(/^\r?\n/, '');

  const frontmatter: Record<string, string | string[]> = {};
  const lines = fmText.split('\n');
  let i = 0;
  while (i < lines.length) {
    const match = /^([a-zA-Z][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!match) {
      i++;
      continue;
    }
    const key = match[1];
    const value = match[2].trim();
    if (value !== '') {
      frontmatter[key] = value;
      i++;
      continue;
    }
    // Block value: gather indented lines (lists or multi-line flow arrays).
    const gathered: string[] = [];
    i++;
    while (i < lines.length && (lines[i].startsWith('  ') || lines[i].trim() === '')) {
      gathered.push(lines[i].trim());
      i++;
    }
    const joined = gathered.join(' ');
    if (joined.trim().startsWith('[')) {
      frontmatter[key] = [...joined.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
    } else {
      const items = gathered.filter((l) => l.startsWith('-')).map((l) => l.replace(/^-\s*/, '').trim());
      if (items.length > 0) frontmatter[key] = items;
    }
  }
  return { frontmatter, body };
}

export function parseBlocks(md: string): Block[] {
  const lines = md.split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const info = line.slice(3).trim();
      const content: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        content.push(lines[i]);
        i++;
      }
      i++; // closing fence
      blocks.push({ type: 'fence', info, content: content.join('\n') });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const tableLines: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        tableLines.push(lines[i].trim());
        i++;
      }
      blocks.push({ type: 'table', lines: tableLines });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].startsWith('```') &&
      !/^(#{1,6})\s/.test(lines[i]) &&
      !/^\s*\|/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'para', lines: para });
  }
  return blocks;
}

function groupSections(blocks: Block[]): Section[] {
  const sections: Section[] = [{ heading: null, blocks: [] }];
  for (const block of blocks) {
    if (block.type === 'heading') {
      sections.push({
        heading: { level: block.level, text: block.text, slug: slugify(block.text) },
        blocks: [],
      });
    } else {
      sections[sections.length - 1].blocks.push(block);
    }
  }
  return sections;
}

function parseTable(lines: string[]): { columns: string[]; rows: { cells: string[] }[] } {
  const rowsRaw = lines.map((line) => {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map((c) => c.trim());
  });
  const columns = rowsRaw[0] ?? [];
  const rows = rowsRaw
    .slice(1)
    .filter((r) => !r.every((c) => c === '' || /^:?-{2,}:?$/.test(c)))
    .map((r) => {
      const cells = [...r];
      while (cells.length < columns.length) cells.push('');
      return { cells };
    });
  return { columns, rows };
}

export async function produceCore(opts: ProducerOptions): Promise<Artifact> {
  const md = await readFile(join(opts.sourcesDir, DOCS_PATH), 'utf8');
  const { frontmatter, body: mdBody } = splitFrontmatter(md);

  const examples: Example[] = [];
  const tables: Record<string, Table> = {};
  const blocks: TabBlock[] = [];
  let bodyLines: string[] = [];
  let description: string | undefined;

  /** Close the current MDX block (if any) and start a new one after. */
  const flushBody = () => {
    const body = bodyLines
      .join('\n')
      .trim()
      // Rewrite site-root-relative links to patternfly.org so they resolve from our site.
      .replace(/\]\(\/(?!\/)/g, '](https://www.patternfly.org/');
    if (body) blocks.push({ type: 'mdx', body });
    bodyLines = [];
  };

  for (const section of groupSections(parseBlocks(mdBody))) {
    const paras = section.blocks.filter((b): b is Extract<Block, { type: 'para' }> => b.type === 'para');
    const sectionTables = section.blocks.filter((b): b is Extract<Block, { type: 'table' }> => b.type === 'table');
    const hbsFences = section.blocks.filter(
      (b): b is Extract<Block, { type: 'fence' }> => b.type === 'fence' && b.info.startsWith('hbs'),
    );

    for (const t of sectionTables) {
      const title = section.heading?.text ?? 'Usage';
      tables[slugify(title)] = { title, ...parseTable(t.lines) };
    }

    if (hbsFences.length > 0 && section.heading) {
      const fence = hbsFences[0];
      const flags = fence.info
        .split(/\s+/)
        .filter((f): f is 'isDeprecated' | 'isBeta' => f === 'isDeprecated' || f === 'isBeta');
      examples.push({
        id: section.heading.slug,
        name: section.heading.text,
        description: paras.length > 0 ? paras.map((p) => p.lines.join(' ')).join('\n\n') : undefined,
        lang: 'hbs',
        source: fence.content,
        flags,
      });
      // Example sections render from the examples referenced in document
      // order; their headings are dropped (the example carries the name).
      flushBody();
      blocks.push({ type: 'example', exampleId: section.heading.slug });
      continue;
    }

    if (section.heading?.slug === 'tabs-overview' && paras.length > 0) {
      description = paras[0].lines.join(' ');
    }

    if (paras.length > 0) {
      if (section.heading) bodyLines.push(`${'#'.repeat(section.heading.level)} ${section.heading.text}`, '');
      for (const p of paras) bodyLines.push(p.lines.join('\n'), '');
    }
    // Sections with only tables contribute their tables; their headings are
    // dropped (the table title carries the label).
  }
  flushBody();

  // Pre-render the curated examples to static HTML. Only these selected
  // examples are shipped in the artifact (the upstream file documents ~40);
  // the total is recorded in tab metadata.
  const render = await createTabsRenderer(join(opts.sourcesDir, PARTIALS_DIR));
  const totalUpstreamExamples = examples.length;
  for (const example of examples) {
    if (RENDERED_EXAMPLES.has(example.id)) {
      example.renderedHtml = render(example.source);
    }
  }
  const selected = examples.filter((example) => RENDERED_EXAMPLES.has(example.id));
  if (selected.length !== RENDERED_EXAMPLES.size) {
    const found = selected.map((e) => e.id).join(', ');
    throw new Error(`[core] expected to render ${[...RENDERED_EXAMPLES].join(', ')} but found only: ${found}`);
  }
  // Only reference the examples we actually ship.
  const selectedIds = new Set(selected.map((example) => example.id));
  const shippedBlocks = blocks.filter((b) => b.type === 'mdx' || selectedIds.has(b.exampleId));

  const htmlTab: Tab = {
    id: 'html',
    label: 'HTML',
    blocks: shippedBlocks,
    examples: selected,
    tables,
    props: [],
    metadata: {
      producerId: 'core',
      cssPrefix: String(frontmatter.cssPrefix ?? ''),
      totalUpstreamExamples,
    },
  };

  return {
    formatVersion: FORMAT_VERSION,
    producer: {
      id: 'core',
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
        tabs: [htmlTab],
      },
    ],
  };
}
