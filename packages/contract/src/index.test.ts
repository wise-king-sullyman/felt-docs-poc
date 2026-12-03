import { describe, expect, it } from 'vitest';
import { Artifact, FORMAT_VERSION } from './index.ts';
import { mergeArtifacts } from './merge.ts';

function tab(id: 'html' | 'react' | 'wc', body = '') {
  return { id, label: id.toUpperCase(), blocks: [{ type: 'mdx', body }], examples: [], tables: {}, props: [] };
}

function artifact(producerId: 'core' | 'react' | 'rhds', tabs: ReturnType<typeof tab>[]) {
  return {
    formatVersion: FORMAT_VERSION,
    producer: {
      id: producerId,
      package: `upstream/${producerId}`,
      version: '1.0.0',
      sourceCommit: 'a'.repeat(40),
      sourceUrl: `https://example.com/${producerId}`,
    },
    docs: [{ section: 'components' as const, id: 'tabs', title: 'Tabs', tabs }],
  };
}

describe('artifact contract', () => {
  it('accepts a well-formed artifact and applies defaults', () => {
    const parsed = Artifact.parse({
      formatVersion: FORMAT_VERSION,
      producer: {
        id: 'core',
        package: 'patternfly/patternfly',
        version: '6.7.0',
        sourceCommit: 'abc123',
        sourceUrl: 'https://github.com/patternfly/patternfly',
      },
      docs: [
        {
          section: 'components',
          id: 'tabs',
          title: 'Tabs',
          tabs: [
            {
              id: 'html',
              label: 'HTML',
              blocks: [{ type: 'mdx', body: 'Hello **world**' }],
              examples: [{ id: 'default', name: 'Default', lang: 'hbs', source: '{{x}}' }],
            },
          ],
        },
      ],
    });
    expect(parsed.docs[0].tabs[0].examples[0].flags).toEqual([]);
    expect(parsed.docs[0].tabs[0].tables).toEqual({});
  });

  it('rejects an unknown formatVersion', () => {
    const result = Artifact.safeParse({ ...artifact('core', [tab('html')]), formatVersion: 99 });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown tab id', () => {
    const result = Artifact.safeParse(artifact('core', [{ ...tab('html'), id: 'angular' }]));
    expect(result.success).toBe(false);
  });
});

describe('mergeArtifacts', () => {
  it('merges 3 tabs from 3 producers into one doc', () => {
    const merged = mergeArtifacts([
      artifact('core', [tab('html', 'core body')]),
      artifact('react', [tab('react', 'react body')]),
      artifact('rhds', [tab('wc', 'wc body')]),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].tabs.map((t) => t.id)).toEqual(['html', 'react', 'wc']);
    expect(merged[0].title).toBe('Tabs');
  });

  it('keeps docs with different section/id separate', () => {
    const a = artifact('core', [tab('html')]);
    const b = { ...artifact('rhds', [tab('wc')]), docs: [{ ...a.docs[0], section: 'patterns' as const }] };
    const merged = mergeArtifacts([a, b]);
    expect(merged).toHaveLength(2);
  });

  it('last producer wins on tab conflicts, conflicts are reported', () => {
    const conflicts: string[] = [];
    const merged = mergeArtifacts(
      [
        artifact('core', [tab('html', 'first')]),
        artifact('rhds', [{ ...tab('html', 'second'), label: 'HTML (RHDS)' }]),
      ],
      (c) => conflicts.push(`${c.doc}:${c.tab}:${c.field}`),
    );
    expect(merged[0].tabs).toHaveLength(1);
    expect(merged[0].tabs[0].blocks[0]).toEqual({ type: 'mdx', body: 'second' });
    expect(conflicts).toEqual(['components/tabs:html:*']);
  });
});
