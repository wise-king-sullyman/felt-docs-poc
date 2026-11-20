const EMPTY_MODULE = 'export default {};';

export async function resolve(specifier, context, nextResolve) {
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.css')) {
    return { format: 'module', shortCircuit: true, source: EMPTY_MODULE };
  }
  return nextLoad(url, context);
}
