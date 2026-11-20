import { evaluate } from '@mdx-js/mdx';
import * as jsxRuntime from 'react/jsx-runtime';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentType } from 'react';

/**
 * Remote MDX: compile the API's body strings with @mdx-js/mdx, run them with
 * the React JSX runtime, and render to static markup at build time.
 * Fallback if this ever proves unworkable: remark/rehype + raw HTML.
 */
export async function renderMdx(
  body: string,
  components: Record<string, ComponentType<Record<string, unknown>>> = {},
): Promise<string> {
  const { default: MDXContent } = await evaluate(body, { ...jsxRuntime, development: false });
  return renderToStaticMarkup(createElement(MDXContent as ComponentType<Record<string, unknown>>, { components }));
}

/** Render a short markdown description (from the API) to HTML. */
export async function renderDescription(description: string | undefined): Promise<string | undefined> {
  if (!description) return undefined;
  return renderMdx(description, {});
}
