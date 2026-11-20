import type { Doc } from '@felt/contract';

/**
 * All site data comes from the Hono API at build time (API_BASE_URL).
 * The site never reads sources/ or data/artifacts/ directly.
 */
const BASE = process.env.API_BASE_URL ?? 'http://127.0.0.1:8787';

export interface PageSummary {
  id: string;
  title: string;
  description?: string;
  tabs: { id: string; label: string }[];
}

export interface ProducerSummary {
  id: string;
  package: string;
  version: string;
  sourceCommit: string;
  sourceUrl: string;
}

export interface VersionIndex {
  version: string;
  sections: { id: string; pages: PageSummary[] }[];
  producers: ProducerSummary[];
}

export async function apiFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    throw new Error(`API request failed: GET ${path} → ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export type { Doc };
