// A first try without a Meko account: a file of public failures takes the place of the memory. It is only read. Nothing is saved, so the next agent learns nothing from it.
import { existsSync, readFileSync } from 'node:fs';
import { keyOf, sameFailure } from './match.js';
import { savedCauses } from './sql.js';

export class SavedCopy {
  constructor(path) {
    if (!existsSync(path)) throw new Error(`There is no file ${path}. In the known-red folder, use --file data/history.jsonl.`);
    try { this.failures = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { throw new Error(`${path} is not a .jsonl file with one failure on each line.`); }
    this.causes = savedCauses(path);
    const days = this.failures.map((f) => f.at.slice(0, 10)).sort();
    Object.assign(this, { repos: [...new Set(this.failures.map((f) => f.repo))], from: days[0], to: days.at(-1) });
  }

  /** "No earlier record" would be misleading for a project that the file knows nothing about. */
  mustKnow(repo) {
    if (!this.repos.some((r) => r.toLowerCase() === repo.toLowerCase())) throw new Error(`This file has no failures of ${repo}, so it cannot answer. It has ${this.repos.join(', ')}. For your own project, connect Meko: see DEVELOPER.md.`);
  }

  async find(failure) {
    const key = keyOf(failure);
    return { failures: key ? this.failures.filter((f) => sameFailure(failure, f)) : [], causes: key ? this.causes.filter((c) => c.key === key) : [] };
  }

  get note() { return `Compared with a saved copy of ${this.failures.length.toLocaleString('en-US')} public failures, ${this.from} to ${this.to}. Nothing newer is in it, Meko was not used, and nothing was saved.`; }

  // What a check would save in Meko.
  async trace() { return undefined; }
  async addFailure() { return undefined; }
  async addLog() { return undefined; }
}
