import { TabsDefault } from '../../demos/TabsDefault.tsx';
import { TabsVertical } from '../../demos/TabsVertical.tsx';
import { TabsDynamic } from '../../demos/TabsDynamic.tsx';

/**
 * Registry of curated React demos. The react artifact's examples reference
 * these by `component` name (e.g. "TabsDefault"); the site maps the name to
 * the adapted component and hydrates it as an island (client:visible).
 */
const registry: Record<string, React.ComponentType> = {
  TabsDefault,
  TabsVertical,
  TabsDynamic,
};

export default function ReactIsland({ component }: { component: string }) {
  const Demo = registry[component];
  if (!Demo) {
    return <p className="example__missing">Unknown demo component: {component}</p>;
  }
  return <Demo />;
}
