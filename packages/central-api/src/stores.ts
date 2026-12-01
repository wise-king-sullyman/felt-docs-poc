import type { ArtifactsBundle } from '@felt/contract';

/**
 * Storage interfaces for the central API. Implementations:
 *  - memoryStores()      — tests and the node entry's bundle store
 *  - createWorkerStores() — Workers KV (under `wrangler dev`, persisted in
 *    .wrangler/state); the node entry pairs a file-backed registry with an
 *    in-memory bundle (the snapshot file carries state across runs).
 */

export interface ProducerRegistrationEntry {
  id: string;
  url: string;
  registeredAt: string;
}

export interface RegistryStore {
  list(): Promise<ProducerRegistrationEntry[]>;
  /** Insert or update (by id). */
  upsert(entry: ProducerRegistrationEntry): Promise<void>;
}

export interface BundleStore {
  get(): Promise<ArtifactsBundle | null>;
  set(bundle: ArtifactsBundle): Promise<void>;
}

export interface Stores {
  registry: RegistryStore;
  bundle: BundleStore;
}

export function memoryRegistryStore(): RegistryStore {
  const entries = new Map<string, ProducerRegistrationEntry>();
  return {
    async list() {
      return [...entries.values()];
    },
    async upsert(entry) {
      entries.set(entry.id, entry);
    },
  };
}

export function memoryBundleStore(): BundleStore {
  let current: ArtifactsBundle | null = null;
  return {
    async get() {
      return current;
    },
    async set(bundle) {
      current = bundle;
    },
  };
}

export function memoryStores(): Stores {
  return { registry: memoryRegistryStore(), bundle: memoryBundleStore() };
}

/** The subset of Workers KV the central API uses. */
export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export function createWorkerStores(kv: KVLike): Stores {
  const registry: RegistryStore = {
    async list() {
      const raw = await kv.get('registry');
      return raw ? (JSON.parse(raw) as ProducerRegistrationEntry[]) : [];
    },
    async upsert(entry) {
      const all = await this.list();
      const next = [...all.filter((e) => e.id !== entry.id), entry];
      await kv.put('registry', JSON.stringify(next));
    },
  };
  const bundle: BundleStore = {
    async get() {
      const raw = await kv.get('bundle');
      return raw ? (JSON.parse(raw) as ArtifactsBundle) : null;
    },
    async set(value) {
      await kv.put('bundle', JSON.stringify(value));
    },
  };
  return { registry, bundle };
}
