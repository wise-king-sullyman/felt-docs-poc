import type { ReactNode } from 'react';

/**
 * Components available to remote MDX bodies. Producers may reference these
 * (e.g. RHDS rh-alert → <Admonition type="warning">).
 */
export function Admonition({ type = 'info', children }: { type?: string; children?: ReactNode }) {
  const label = type === 'warning' ? 'Warning' : type === 'danger' ? 'Important' : 'Note';
  return (
    <aside className={`admonition admonition--${type}`}>
      <p className="admonition__title">{label}</p>
      <div className="admonition__body">{children}</div>
    </aside>
  );
}

export const mdxComponents: Record<string, ComponentTypeLike> = { Admonition };

type ComponentTypeLike = (props: Record<string, unknown>) => ReactNode;
