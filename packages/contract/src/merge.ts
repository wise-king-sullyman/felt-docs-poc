import type { Artifact, Doc, Tab } from './index.ts';

export interface MergeConflict {
  doc: string;
  tab: string;
  field: string;
  message: string;
}

/**
 * Merge producer artifacts into the served docs. Docs are keyed by
 * `section + id`; within a doc, tabs are keyed by tab id. When two producers
 * emit the same tab, the later artifact wins (conflicts are reported through
 * `onConflict` and logged by ingest).
 *
 * Pass artifacts in a stable order (core, react, rhds).
 */
export function mergeArtifacts(
  artifacts: Artifact[],
  onConflict: (conflict: MergeConflict) => void = () => {},
): Doc[] {
  const docs = new Map<string, Doc>();

  for (const artifact of artifacts) {
    for (const incoming of artifact.docs) {
      const key = `${incoming.section}/${incoming.id}`;
      let merged = docs.get(key);
      if (!merged) {
        merged = { ...incoming, tabs: [] };
        docs.set(key, merged);
      } else if (merged.title !== incoming.title) {
        onConflict({
          doc: key,
          tab: '*',
          field: 'title',
          message: `title conflict: "${merged.title}" vs "${incoming.title}" (last wins)`,
        });
        merged.title = incoming.title;
      }

      for (const tab of incoming.tabs) {
        const existing = merged.tabs.find((t: Tab) => t.id === tab.id);
        if (existing) {
          onConflict({
            doc: key,
            tab: tab.id,
            field: '*',
            message: `tab "${tab.id}" emitted by more than one producer (last wins: ${artifact.producer.id})`,
          });
          // Last wins: replace in place, keeping tab order stable.
          Object.assign(existing, tab);
        } else {
          merged.tabs.push(tab);
        }
      }
    }
  }

  return [...docs.values()];
}
