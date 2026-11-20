#!/usr/bin/env node
/**
 * Fetch pinned source files from GitHub into sources/ (gitignored).
 *
 * Reads sources.lock.json. Each source has a repo, a pinned commit, and a list
 * of include entries:
 *   - { type: "file", path }                 → fetched via raw.githubusercontent.com
 *   - { type: "dir", path, glob?, only? }    → enumerated via the GitHub contents
 *                                              API at the pinned commit, then fetched.
 *
 * Files land at sources/<key>/<repo-relative-path> so relative references
 * between synced files keep working.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const lock = JSON.parse(readFileSync(join(root, 'sources.lock.json'), 'utf8'));
const outRoot = join(root, 'sources');

const GH_API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const HEADERS = { 'User-Agent': 'felt-docs-poc-sync' };

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

async function listDir(repo, commit, path) {
  const res = await fetch(`${GH_API}/repos/${repo}/contents/${encodeURI(path)}?ref=${commit}`, {
    headers: HEADERS,
  });
  if (!res.ok) {
    throw new Error(`GitHub contents API ${res.status} for ${repo}:${path} (rate limited?)`);
  }
  const listing = await res.json();
  return listing.filter((f) => f.type === 'file').map((f) => f.path);
}

async function fetchRaw(repo, commit, path) {
  const res = await fetch(`${RAW}/${repo}/${commit}/${encodeURI(path)}`, { headers: HEADERS });
  if (!res.ok) {
    throw new Error(`raw fetch ${res.status} for ${repo}:${path}`);
  }
  return res.text();
}

let total = 0;
await rm(outRoot, { recursive: true, force: true });

for (const [key, source] of Object.entries(lock.sources)) {
  let count = 0;
  for (const entry of source.include) {
    let files;
    if (entry.type === 'dir') {
      files = await listDir(source.repo, source.commit, entry.path);
      if (entry.glob) {
        const re = globToRegExp(entry.glob);
        files = files.filter((f) => re.test(basename(f)));
      }
      if (entry.only) {
        files = files.filter((f) => entry.only.includes(basename(f)));
      }
    } else {
      files = [entry.path];
    }
    for (const file of files) {
      const content = await fetchRaw(source.repo, source.commit, file);
      const dest = join(outRoot, key, file);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content);
      count++;
    }
  }
  console.log(`✓ ${key}: ${count} files @ ${source.commit.slice(0, 10)}`);
  total += count;
}

console.log(`\nsynced ${total} files into sources/`);
