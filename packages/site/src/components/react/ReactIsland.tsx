/**
 * Registry of React demos. The react artifact's examples reference these by
 * `component` name (the vendored file's basename in src/demos); the site
 * maps the name to the component and hydrates it as an island
 * (client:visible). Adding a demo = dropping its file in src/demos.
 *
 * Each demo file's main export is expected to match its file name
 * (TabsDefault.tsx → export const TabsDefault), with a fallback to the
 * first exported component.
 */
const modules = import.meta.glob<Record<string, unknown>>('../../demos/*.tsx', { eager: true });

function isComponent(value: unknown): value is React.ComponentType {
  return (
    (typeof value === 'function' || (typeof value === 'object' && value !== null && '$$typeof' in value)) &&
    value !== null
  );
}

const registry: Record<string, React.ComponentType> = {};
for (const [path, mod] of Object.entries(modules)) {
  const fileName = path.split('/').pop()!.replace('.tsx', '');
  const named = mod[fileName];
  const component = isComponent(named) ? named : Object.values(mod).find(isComponent);
  if (component) registry[fileName] = component;
}

export default function ReactIsland({ component }: { component: string }) {
  const Demo = registry[component];
  if (!Demo) {
    return <p className="example__missing">Unknown demo component: {component}</p>;
  }
  return <Demo />;
}
