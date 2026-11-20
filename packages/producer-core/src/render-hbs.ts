import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Handlebars from 'handlebars';

/**
 * Renders PatternFly example snippets (`{{#> tabs}}...`) to static HTML using
 * the synced component partials plus the small set of helpers the partials
 * rely on. The upstream docs site implements these helpers in its build; here
 * we provide minimal equivalents (the POC's sanctioned hand-normalization).
 *
 * Known limitations (none hit by the curated examples):
 *  - `pfIcon` renders a placeholder element instead of inline SVG.
 *  - The cross-component `button` partial (used by scroll buttons) is a stub.
 */
export async function createTabsRenderer(partialsDir: string): Promise<(hbsSource: string) => string> {
  const hb = Handlebars.create();

  for (const file of await readdir(partialsDir)) {
    if (!file.endsWith('.hbs')) continue;
    const name = file.replace(/\.hbs$/, '');
    hb.registerPartial(name, await readFile(join(partialsDir, file), 'utf8'));
  }

  // Versioned class prefix, e.g. <div class="pf-v6-c-tabs">
  hb.registerHelper('pfv', () => 'pf-v6-c-');
  hb.registerHelper('ternary', (condition: unknown, a: unknown, b: unknown) => (condition ? a : b));
  hb.registerHelper('inverse', (value: unknown) => !value);
  hb.registerHelper('concat', (...args: unknown[]) => {
    // Last element is the Handlebars options object.
    return args.slice(0, -1).join('');
  });
  hb.registerHelper(
    'unlessIfEquals',
    function (this: unknown, a: unknown, b: unknown, options: { fn: (ctx: unknown) => string; inverse: (ctx: unknown) => string }) {
      return a === b ? options.inverse(this) : options.fn(this);
    },
  );
  // Icon placeholder: upstream inlines SVG by name; demos stay functional.
  hb.registerHelper('pfIcon', (name: unknown) => `<i class="pf-v6-svg" data-icon="${String(name ?? '')}" aria-hidden="true"></i>`);

  // Stub for the Button component partial (only referenced by scroll buttons,
  // which the curated examples do not render).
  if (!('button' in hb.partials)) {
    hb.registerPartial(
      'button',
      `<button type="button" class="{{pfv}}button{{#if button--IsDisabled}} pf-m-disabled{{/if}}"{{#if button--IsDisabled}} disabled{{/if}}{{#if button--aria-label}} aria-label="{{button--aria-label}}"{{/if}}>{{pfIcon button--icon}}</button>`,
    );
  }

  return (hbsSource: string) => {
    const html = hb.compile(hbsSource)({});
    return html.replace(/\n{3,}/g, '\n\n').trim();
  };
}
