import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { withDefaultConfig } from 'react-docgen-typescript';
import type { PropsTable } from '@felt/contract';

const require = createRequire(import.meta.url);

/**
 * Resolve the shipped type declarations for a Tabs component export. Docgen
 * runs against the published @patternfly/react-core type definitions (the
 * exact version pinned in producer.config.json) so cross-package imports like
 * `../Button` resolve.
 */
function resolveComponentDts(name: string): string | null {
  const candidates = [`@patternfly/react-core/dist/esm/components/Tabs/${name}.d.ts`];
  for (const candidate of candidates) {
    try {
      return require.resolve(candidate);
    } catch {
      // try next strategy
    }
  }
  try {
    const packageJson = require.resolve('@patternfly/react-core/package.json');
    const fallback = join(dirname(packageJson), 'dist/esm/components/Tabs', `${name}.d.ts`);
    if (existsSync(fallback)) return fallback;
  } catch {
    // package layout unknown
  }
  return null;
}

/** Declaration parents that come from React's intrinsic attribute types. */
const REACT_INTRINSIC_PARENTS = new Set([
  'AllHTMLAttributes',
  'HTMLAttributes',
  'AriaAttributes',
  'DOMAttributes',
  'ClassAttributes',
  'Component',
  'FunctionComponent',
]);

export function extractProps(componentNames: string[]): PropsTable[] {
  const parser = withDefaultConfig({
    shouldRemoveUndefinedFromDefault: true,
    shouldExtractLiteralValuesFromEnum: true,
    savePropValueAsString: true,
  });

  const tables: PropsTable[] = [];
  for (const name of componentNames) {
    const file = resolveComponentDts(name);
    if (!file) {
      console.warn(`[producer-react] no type declarations found for "${name}", skipping`);
      continue;
    }
    const results = parser.parse(file);
    for (const result of results) {
      const props = Object.entries(result.props ?? {})
        .filter(([propName]) => propName !== 'key' && propName !== 'ref')
        .filter(([, prop]) => {
          const parent = prop.declarations?.[0]?.name ?? '';
          return !REACT_INTRINSIC_PARENTS.has(parent);
        })
        .map(([propName, prop]) => ({
          name: propName,
          type: prop.type?.name ?? 'unknown',
          description: prop.description ?? '',
          defaultValue: prop.defaultValue?.value,
          required: Boolean(prop.required),
          deprecated: prop.deprecated ?? /@deprecated/i.test(prop.description ?? ''),
          parent: prop.declarations?.[0]?.name,
        }));
      if (props.length === 0) continue;
      tables.push({ component: name, props });
    }
  }
  return tables;
}
