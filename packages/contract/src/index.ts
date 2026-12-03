import { z } from 'zod';

/**
 * Bump when the artifact shape changes in a way ingest or the API cannot
 * handle. Producers emit this value; ingest rejects anything else.
 */
export const FORMAT_VERSION = 2;

export const ProducerId = z.enum(['core', 'react', 'rhds']);
export type ProducerId = z.infer<typeof ProducerId>;

export const TabId = z.enum(['html', 'react', 'wc']);
export type TabId = z.infer<typeof TabId>;

export const TableRow = z.object({ cells: z.array(z.string()) });
export type TableRow = z.infer<typeof TableRow>;

export const Table = z.object({
  /** Human-readable table title, e.g. "Default tabs usage". */
  title: z.string(),
  columns: z.array(z.string()).min(1),
  rows: z.array(TableRow),
});
export type Table = z.infer<typeof Table>;

export const Example = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  /** Source language: "hbs" | "tsx" | "html" | ... */
  lang: z.string().min(1),
  /** Code shown to the reader. */
  source: z.string(),
  /** Pre-rendered demo markup (PF core static HTML, RHDS web components). */
  renderedHtml: z.string().optional(),
  /** Curated React demo component name, resolvable by the site demo registry. */
  component: z.string().optional(),
  flags: z.array(z.enum(['isDeprecated', 'isBeta'])).default([]),
});
export type Example = z.infer<typeof Example>;

export const PropsEntry = z.object({
  name: z.string(),
  type: z.string(),
  description: z.string().default(''),
  defaultValue: z.string().optional(),
  required: z.boolean().default(false),
  deprecated: z.boolean().default(false),
  parent: z.string().optional(),
});
export type PropsEntry = z.infer<typeof PropsEntry>;

export const PropsTable = z.object({
  component: z.string(),
  props: z.array(PropsEntry),
});
export type PropsTable = z.infer<typeof PropsTable>;

/**
 * A tab's content, in document order: prose (MDX) interleaved with
 * references to structured examples by id. This is what keeps descriptions
 * and their examples together — a flat body + separate examples list cannot
 * express interleaving.
 */
export const TabBlock = z.union([
  z.object({ type: z.literal('mdx'), body: z.string() }),
  z.object({ type: z.literal('example'), exampleId: z.string() }),
]);
export type TabBlock = z.infer<typeof TabBlock>;

export const Tab = z.object({
  /** Merge key within a doc. "html" | "react" | "wc". */
  id: TabId,
  label: z.string(),
  /** Ordered content: MDX prose blocks interleaved with example references. */
  blocks: z.array(TabBlock),
  examples: z.array(Example).default([]),
  tables: z.record(z.string(), Table).default({}),
  props: z.array(PropsTable).default([]),
  /** Producer-specific metadata (e.g. required CDN module imports for WC demos). */
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type Tab = z.infer<typeof Tab>;

export const Doc = z.object({
  /** Merge key across producers. */
  section: z.enum(['components', 'patterns']),
  id: z.string().min(1),
  title: z.string(),
  description: z.string().optional(),
  tabs: z.array(Tab),
});
export type Doc = z.infer<typeof Doc>;

export const ProducerMeta = z.object({
  id: ProducerId,
  /** Upstream repo (owner/name). */
  package: z.string(),
  /** Upstream package version the commit corresponds to. */
  version: z.string(),
  sourceCommit: z.string(),
  sourceUrl: z.string(),
});
export type ProducerMeta = z.infer<typeof ProducerMeta>;

export const Artifact = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  producer: ProducerMeta,
  docs: z.array(Doc),
});
export type Artifact = z.infer<typeof Artifact>;

/** Validated + merged bundle as served by the API (and bundled into the Worker). */
export const ArtifactsBundle = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  generatedAt: z.string(),
  producers: z.array(ProducerMeta),
  docs: z.array(Doc),
});
export type ArtifactsBundle = z.infer<typeof ArtifactsBundle>;

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/\(.*?\)/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}

export { mergeArtifacts } from './merge.ts';
export type { MergeConflict } from './merge.ts';
