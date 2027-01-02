// What Known Red keeps in Meko, all of it append-only:
//   failure  one test that failed in one job
//   outcome  what a rerun of the same commit did
//   log      the saved log part of a failure that was recorded before log parts were kept
//   proposal a cause that an agent found. Nobody is shown it until a person approves it
//   review   what a person decided about a proposal
//   cause    an approved cause and the pull request that fixes it (promoted to the datapack's shared memory)
// Promoting moves a memory: it leaves search and loses its metadata. So a cause carries its whole record in its text.
// The failed part of each log is a file (a Meko artifact). A file can only be read by its hash, so the failure's record holds it. On Meko's free plan a file expires 30 days after it was last read.
// With a key of their own, each member of a datapack searches and opens only what they saved. The list shows an owner everyone's text. So on Meko Cloud every record is also written into its text.
// Every distinct failure has its own case in Meko: one conversation id for its records, one for the answers given about it.
// Meko ranks by likeness, so in a busy repo the lookalikes push the exact matches out. Searching one case avoids that.
import { createHash, randomUUID } from 'node:crypto';
import { keyOf, sameFailure, cleanBranch } from './match.js';
import { outcomeText, recordText } from './report.js';

const AGENT = 'known_red:ci';
const FIELDS = {
  failure: ['kind', 'rid', 'key', 'repo', 'test', 'error', 'branch', 'sha', 'run', 'job', 'at', 'outcome', 'rerunAt', 'firstRerun', 'firstRerunAt', 'log', 'by'],
  log: ['kind', 'rid', 'key', 'of', 'log', 'at', 'by'],
  outcome: ['kind', 'rid', 'key', 'of', 'outcome', 'rerunAt', 'firstRerun', 'firstRerunAt', 'at', 'by'],
  proposal: ['kind', 'rid', 'key', 'repo', 'test', 'error', 'text', 'pr', 'at', 'by'],
  review: ['kind', 'rid', 'key', 'of', 'approved', 'at'],
  cause: ['kind', 'rid', 'key', 'repo', 'test', 'text', 'pr', 'at', 'merged', 'by'],
};
const HASH = /^[0-9a-f]{64}$/;
const HEX = [...'0123456789abcdef'];
const readMeta = (m) => (typeof m === 'string' ? JSON.parse(m) : m ?? {});
/** The record written on the last line of a memory's text. Everything above it can hold a stranger's words. */
const inText = (m) => { try { const r = JSON.parse(m.data.match(/\nRecord: (\{[^\n]*\})\s*$/)[1]); return pick(r, FIELDS[r.kind]); } catch { return undefined; } };
const pick = (o, names) => Object.fromEntries(names.filter((n) => o[n] !== undefined).map((n) => [n, typeof o[n] === 'string' ? o[n].replaceAll('\0', '') : o[n]])); // Meko Cloud refuses a text with a zero byte, and test output can hold one
/** Does a rerun tell us something that this record does not say yet? */
export const isNews = (f, known) => (f.outcome ?? 'none') !== 'none' && f.outcome !== known.outcome || Boolean(f.firstRerun) && f.firstRerun !== known.firstRerun;

export async function pool(items, size, fn) {
  const out = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export function toRecord(f) {
  const r = { kind: 'failure', outcome: 'none', ...f, branch: cleanBranch(f.branch), key: keyOf(f) };
  r.rid = `${r.repo}/${r.run}/${r.job}/${r.test}`;
  return pick(r, FIELDS.failure);
}

const PROPOSED = 'Proposed cause '; // how the text of a proposal and of a person's decision starts

export class Ledger {
  constructor(meko, { name = 'ci-failures' } = {}) { this.meko = meko; this.name = name; this.read = new Map(); this.lostLogs = 0; this.wait = 1000; }
  // by: which agent is writing ("claude-code", "codex"). Unset for imports and the command line.

  async open() {
    // Listing datapacks needs a conversation, and a conversation needs a datapack. An account without a default one can only start with an id of its own.
    const setup = await this.meko.call('conversation_create', { agent_id: AGENT, title: 'Known Red: open the ledger' })
      .catch((e) => { if (/datapack_id/.test(e.message)) return { id: randomUUID().replaceAll('-', '') }; throw e; });
    const list = await this.meko.call('datapack_list', { conversation_id: setup.id });
    const packs = Array.isArray(list) ? list : list.datapacks ?? [];
    const found = packs.find((p) => (p.datapack_name ?? p.name) === this.name);
    this.pack = found?.datapack_id ?? found?.id ?? await this.create(setup.id, packs.map((p) => p.datapack_name ?? p.name));
    this.conversation = (await this.meko.call('conversation_create', { datapack_id: this.pack, agent_id: AGENT, title: 'Known Red ledger' })).id;
    return this;
  }

  async create(conversation_id, others) {
    try {
      return (await this.meko.call('datapack_create', { conversation_id, name: this.name, description: 'CI failures, what their reruns did, and known causes' })).datapack_id;
    } catch (e) {
      throw new Error(`Meko could not create the datapack "${this.name}" (${e.message}). ${others.length
        ? `Nothing was saved. To use one you already have, add --pack NAME to the command. You have: ${others.join(', ')}.`
        : 'Nothing was saved. This account has no datapack at all, so Known Red has nowhere to save. Try again later, or ask somebody to share a datapack with you and add --pack NAME.'}`);
    }
  }

  ask(tool, args) {
    return this.meko.call(tool, { conversation_id: this.conversation, datapack_id: this.pack, agent_id: AGENT, ...args });
  }

  /** For tools that know nothing about agents. */
  askPlain(tool, args) { return this.meko.call(tool, { conversation_id: this.conversation, datapack_id: this.pack, ...args }); }

  /**
   * A fixed conversation id for one distinct failure, so every agent that meets it opens the same case.
   * Answers get their own: on Meko Cloud a conversation that memory_add started has no owner and takes no messages.
   */
  caseOf(key, part = 'records') { return createHash('sha256').update(`${this.pack} ${key}${part === 'records' ? '' : ` ${part}`}`).digest('hex').slice(0, 32); }

  async write(record, text, conversation = this.caseOf(record.key)) {
    const meta = pick(record, FIELDS[record.kind]);
    const full = this.canPage || record.kind === 'cause' ? `${text}\nRecord: ${JSON.stringify(meta)}` : text;
    const r = await this.ask('memory_add', { conversation_id: conversation, text: full, metadata: this.meko.metaAsText ? JSON.stringify(meta) : meta });
    return r.results?.[0]?.id;
  }

  async addFailure(f) {
    const r = toRecord({ by: this.by, ...f });
    if (!r.key) return null; // no error text: it could never be matched exactly
    r.log ??= await this.keepLog(f);
    return this.write(r, recordText(r));
  }

  addOutcome(failure, outcome, at = new Date().toISOString()) {
    const r = toRecord(failure);
    const { rerunAt, firstRerun, firstRerunAt } = failure;
    return this.write({ kind: 'outcome', rid: `${r.rid}#${outcome}${firstRerun ? `#first ${firstRerun}` : ''}`, key: r.key, of: r.rid, outcome, rerunAt, firstRerun, firstRerunAt, at, by: this.by },
      `Rerun result for CI failure ${r.key}. ${r.repo} test ${r.test}. ${outcomeText({ outcome, firstRerun })}`);
  }

  /** Saves the failed part of the log as a file and returns its hash. Losing it must never cost the failure record or the answer. */
  async keepLog({ excerpt, test, run }) {
    if (!excerpt) return undefined;
    const filename = `${run}-${test.replace(/[^\w.-]+/g, '_').slice(0, 80)}.log`;
    try {
      const { content_hash: hash } = await this.ask('artifact_put', { filename, content_type: 'text/plain', content_base64: Buffer.from(excerpt).toString('base64') });
      if (HASH.test(hash)) return hash;
    } catch { /* counted below: Meko Cloud refuses many files in one minute */ }
    this.lostLogs++;
    return undefined;
  }

  /** For a failure that was recorded without its log part. An agent may be waiting for its answer, so this never throws. */
  async addLog(f) {
    const r = toRecord(f); const log = await this.keepLog(f);
    if (!log) return undefined;
    try {
      await this.write({ kind: 'log', rid: `${r.rid}#log`, key: r.key, of: r.rid, log, at: new Date().toISOString(), by: this.by }, `Log part saved for CI failure ${r.key}. ${r.repo} test ${r.test}.`);
      return log;
    } catch { this.lostLogs++; return undefined; }
  }

  async readLog(hash) {
    if (!HASH.test(hash)) throw new Error('Give the 64-character id that the check printed.');
    return Buffer.from((await this.ask('artifact_get', { content_hash: hash })).content_base64, 'base64').toString();
  }

  /** An agent's finding. It waits in a list of its own, so no check can return it before a person has approved it. */
  async propose({ repo, test, error, text, pr }) {
    const key = keyOf({ repo, test, error });
    if (!key) throw new Error('A cause needs the repo, the test and its error text.');
    if (error.length > 4000) throw new Error('Give only the error line, not the whole log.');
    if (text.length > 1000) throw new Error('Keep the cause under 1,000 characters.');
    if (pr && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr)) throw new Error('The pull request must be a github.com link.');
    const rid = createHash('sha256').update(JSON.stringify([key, text, pr])).digest('hex').slice(0, 8);
    const id = await this.write({ kind: 'proposal', rid, key, repo, test, error, text, pr, at: new Date().toISOString(), by: this.by },
      `${PROPOSED}${rid} for CI failure ${key}. ${text}`, this.caseOf('proposals'));
    if (!id) throw new Error('Meko did not save the cause.');
    return rid;
  }

  /** Proposals that no person has looked at yet, oldest first. An agent's later proposal for the same failure corrects its earlier one and replaces it for good. */
  async proposals() {
    const rows = await this.readAll(PROPOSED); // a person is waiting for this list
    const done = new Set(rows.filter((r) => r.kind === 'review').map((r) => r.of)); const latest = new Map();
    const all = [...new Map(rows.filter((r) => r.kind === 'proposal').map((r) => [r.rid, r])).values()].sort((a, b) => (a.at < b.at ? -1 : 1));
    for (const r of all) {
      const same = r.by ? `${r.key} ${r.by}` : r.rid;
      latest.set(same, { ...r, replaced: latest.has(same) ? [...latest.get(same).replaced, latest.get(same).text] : [] });
    }
    return [...latest.values()].filter((r) => !done.has(r.rid)).sort((a, b) => (a.at < b.at ? -1 : 1));
  }

  /** A person's decision, written down last: if sharing the cause fails, the proposal stays in the list. */
  async review(proposal, approved) {
    if (approved) await this.addCause(proposal);
    const at = new Date().toISOString();
    await this.write({ kind: 'review', rid: `${proposal.rid}#${at}`, key: proposal.key, of: proposal.rid, approved, at },
      `${PROPOSED}${proposal.rid} for CI failure ${proposal.key} was ${approved ? 'approved' : 'rejected'} by a person.`, this.caseOf('proposals'));
  }

  async addCause({ repo, test, error, text, pr, merged, by }) {
    const key = keyOf({ repo, test, error });
    if (!key) throw new Error('A cause needs the repo, the test and its error text.');
    const at = new Date().toISOString();
    const record = { kind: 'cause', rid: `${key}#${pr ?? at}`, key, repo, test, text, pr, merged, at, by };
    const id = await this.write(record, `Known cause for CI failure ${key}. ${text}`);
    if (!id) throw new Error('Meko did not save the cause.');
    await this.ask('memory_promote', { memory_ids: [id] });
    this.shared = undefined;
    return id;
  }

  /** The shared causes. Kept for a minute, so an agent that keeps running gets a cause that a person approved in the meantime. */
  causes() {
    if (this.shared && Date.now() - this.shared.at < 60_000) return this.shared.rows;
    const rows = this.pages({ promoted: true }, 'promoted_memories').then((l) => l.map(inText).filter((r) => r?.kind === 'cause'));
    this.shared = { at: Date.now(), rows };
    rows.catch(() => { this.shared = undefined; });
    return rows;
  }

  async pages(args, field) {
    const get = (page) => this.ask('memory_get_all', { ...args, ...(this.canPage && { page, page_size: 100 }) });
    const first = await get(1);
    const more = this.canPage ? await pool(Array.from({ length: Math.max(0, first.total_pages - 1) }, (_, i) => i + 2), 6, get) : [];
    const rows = [first, ...more].flatMap((p) => p[field] ?? []);
    if (rows.length < first.total) throw new Error(`Meko listed ${rows.length} of ${first.total} memories.`);
    return rows;
  }

  /** What other members of the datapack saved. Meko shows it only to an owner or a maintainer; for everyone else this is empty. Kept for a minute, so one run with many failures reads it once. */
  team() {
    if (!this.meko.can('memory_get_all', 'user_id')) return [];
    if (this.others && Date.now() - this.others.at < 60_000) return this.others.rows;
    const rows = this.ask('memory_get_all', { page: 1, page_size: 1 }).then(async ({ authors = [], memories = [] }) => {
      if (!authors.length || (authors.length === 1 && memories[0]?.is_mine !== false)) return []; // nobody else has saved anything
      const lists = await pool(authors, 4, (a) => this.pages({ user_id: a.user_id }, 'memories'));
      return lists.flat().filter((m) => m.is_mine === false).map(inText).filter(Boolean);
    });
    this.others = { at: Date.now(), rows };
    rows.catch(() => { this.others = undefined; });
    return rows;
  }

  /** Meko Cloud lists memories in pages. Meko on a computer lists only the newest 20. */
  get canPage() { return this.meko.can('memory_get_all', 'page'); }

  /** Looks in this failure's own case, then checks every record again. */
  async find(failure, limit = 1000) { // the most often seen failure so far came back 151 times in one month
    const key = keyOf(failure);
    if (!key) return { failures: [], causes: [] };
    const query = `CI failure ${key}. ${failure.repo} test ${failure.test}`.slice(0, 900);
    // Meko on a computer never gives more than 100 records at once, but it can leave out the ones we have. Meko Cloud gives as many as asked for and has no filters.
    const search = async (had) => {
      const { results = [] } = await this.ask('memory_search', { query, run_id: this.caseOf(key), limit, ...(had.length && { filters: JSON.stringify({ rid: { nin: had.map((r) => r.rid) } }) }) });
      const got = results.map((r) => readMeta(r.metadata)); const all = [...had, ...got];
      return got.length >= 100 && all.length < limit && this.meko.can('memory_search', 'filters') ? search(all) : all;
    };
    const [mine, causes, team] = await Promise.all([search([]), this.causes(), this.team()]);
    const all = [...mine, ...team];
    const exact = all.filter((m) => m.key === key && (m.kind !== 'failure' || sameFailure(failure, m)));
    return { ...join(exact), causes: causes.filter((c) => c.key === key).sort((a, b) => (a.at < b.at ? -1 : 1)) }; // newest last
  }

  /** Everything, for the dashboard. Only known fields are copied: Meko's own rows also carry the member's name and email. */
  async all() {
    const [rows, causes] = await Promise.all([this.readAll(), this.causes()]);
    return { failures: join(rows.flatMap((m) => (FIELDS[m.kind] ? [pick(m, FIELDS[m.kind])] : []))).failures, causes };
  }

  /** Neither kind of Meko can list one conversation, so this reads every record. On Meko Cloud the list holds them, except records saved before 28 December 2026: those need one call each, so there it can read only those whose text starts a certain way. */
  readAll(start = '') { return this.canPage ? this.readPages(start) : this.readByKey(); }

  async readPages(start) {
    const list = (await this.pages({}, 'memories')).filter((m) => typeof m.data !== 'string' || m.data.startsWith(start));
    // Records never change once saved, so each one is read only once.
    return pool(list, 8, async (m) => {
      const said = inText(m); if (said || m.is_mine === false) return said ?? {}; // Meko refuses to open someone else's
      if (!this.read.has(m.id)) this.read.set(m.id, readMeta((await this.ask('memory_get_by_id', { memory_id: m.id })).metadata));
      return this.read.get(m.id);
    });
  }

  /**
   * Keys are spread evenly, so asking for one first digit at a time gives small groups. A full group is split again. One whole key cannot be split, so there it asks for the records it has not had yet.
   * Meko leaves out memories whose text is too far from the question. So when some are missing it asks again, in words closer to theirs.
   */
  async readByKey() {
    const MOST = 100; const rows = new Map();
    const { total } = await this.ask('memory_get_all', {});
    const gather = async (query) => {
      const search = async (filters) => {
        const { results } = await this.ask('memory_search', { query, limit: MOST, filters: JSON.stringify(filters) });
        for (const r of results) rows.set(r.id, readMeta(r.metadata));
        return results;
      };
      const rest = async (key, had) => {
        const results = await search({ AND: [{ key }, { rid: { nin: had } }] });
        if (results.length) await rest(key, [...had, ...results.map((r) => readMeta(r.metadata).rid)]);
      };
      const group = async (start) => {
        const results = await search({ key: { contains: start } });
        if (results.length < MOST) return;
        if (start.length === 18) return rest(start, results.map((r) => readMeta(r.metadata).rid));
        await pool(HEX, 4, (d) => group(start + d));
      };
      await pool(HEX, 4, (d) => group(`kr${d}`));
    };
    await gather('CI failure');
    const asked = new Set();
    while (rows.size < total) {
      const next = [...new Set([...rows.values()].map((r) => r.repo).filter(Boolean))].flatMap((repo) => [`${repo} test failed with: Error`, `${repo} test failed with: AssertionError: expected, received. No rerun recorded.`, `Rerun result for CI failure. ${repo} test. A rerun of the same commit passed.`]).find((q) => !asked.has(q));
      if (!next) throw new Error(`Meko listed ${rows.size} of ${total} memories. Use a datapack that only Known Red writes to.`);
      asked.add(next); await gather(next);
    }
    return [...rows.values()];
  }

  /** Saves why an agent was told what it was told, next to earlier answers about the same failure. */
  async trace(failure, decision, cause) {
    const key = keyOf(failure);
    const start = (part) => this.meko.call('conversation_create', { datapack_id: this.pack, agent_id: AGENT, title: `${failure.repo} ${failure.test}`.slice(0, 180), ...(part && { session_id: this.caseOf(key, part) }) });
    // A conversation belongs to whoever started it, and Meko tells everyone else that it does not exist. They get one of their own.
    const c = await start(key && 'answers').catch(async (e) => {
      if (!key || !/not found/.test(e.message)) throw e;
      const { criteria } = await this.ask('memory_get_all', { mine: true });
      return start(criteria?.user_id && `answers ${criteria.user_id}`);
    });
    const message = {
      conversation_id: c.id, datapack_id: this.pack, agent_id: AGENT,
      input: `Is this failure mine? ${failure.repo}, ${failure.test}, branch ${cleanBranch(failure.branch)}, commit ${failure.sha.slice(0, 9)}: ${failure.error}`,
      output: `${decision.title}. ${decision.advice}`,
      reasoning: `${decision.reason}${cause ? ` Known cause reused: ${cause.text}${cause.pr ? ` (${cause.pr})` : ''}${cause.by ? ` Found by ${cause.by}.` : ''}` : ''}${this.by ? ` Asked by ${this.by}.` : ''}`,
      plan: [decision.advice],
    };
    // Meko Cloud sometimes does not know a conversation it has just created.
    for (let tries = 0; ; tries++) {
      try { await this.meko.call('conversation_add_message', message); return c.id; } catch (e) {
        if (tries === 2 || !/not found/.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, this.wait));
      }
    }
  }
}

/** Applies outcome and log records to their failures and drops repeats of the same record. */
export function join(rows) {
  const by = (kind) => [...new Map(rows.filter((r) => r.kind === kind).map((r) => [r.rid, r])).values()];
  const late = new Map(by('outcome').sort((a, b) => (a.at < b.at ? -1 : 1)).map((o) => [o.of, pick(o, ['outcome', 'rerunAt', 'firstRerun', 'firstRerunAt'])]));
  const logs = new Map(by('log').map((l) => [l.of, l.log]));
  return {
    failures: by('failure').map((f) => pick({ ...f, ...late.get(f.rid), log: f.log ?? logs.get(f.rid) }, FIELDS.failure)),
  };
}
