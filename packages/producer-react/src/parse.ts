/**
 * Markdown parsing helpers (shared shape with producer-core; producers are
 * intentionally self-contained for the POC).
 */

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

export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'fence'; info: string; content: string }
  | { type: 'table'; lines: string[] }
  | { type: 'para'; lines: string[] };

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

export const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled';
