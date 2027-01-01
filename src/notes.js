// Fix notes in Meko's knowledge base, and the loop that improves them:
// an agent's search finds nothing, a person approves the cause that was missing, and Meko runs the same search again.
import { createHash } from 'node:crypto';
import { normalise } from './match.js';
import { pool } from './ledger.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortName = (test) => test.split(' > ').at(-1);

/** What an agent searches for, and also the first line of a note, so a later search has something to meet. */
export const question = ({ test, error }) => `${test ? `${shortName(test)}: ` : ''}${error}`.replace(/\s+/g, ' ').slice(0, 400);

export function noteText(c) {
  const fix = c.pr ? `Fixed by ${c.pr}${c.merged ? `, merged ${c.merged}` : ''}. ` : '';
  return `# ${question(c)}\n\n${c.text}\n\n${fix}Project ${c.repo}. Full test name: ${c.test}\n`;
}

/**
 * Saves one note. Meko knows a file by its content, so saving it twice keeps one copy.
 * True once it can be searched, false when Meko is still indexing it.
 */
export async function saveNote(ledger, cause, { every = 3000, tries = 15 } = {}) {
  const bytes = Buffer.from(noteText(cause)); const hash = createHash('sha256').update(bytes).digest('hex');
  const slot = await ledger.ask('knowledgebase_upload_document', {
    filename: `fix-${hash.slice(0, 12)}.md`, size: bytes.length, content_hash: hash, content_head_base64: bytes.subarray(0, 3072).toString('base64'),
  });
  if (!slot.already_uploaded) await ledger.meko.upload(slot, bytes);
  for (let i = 0; i < tries; i++) {
    if (i || !slot.already_uploaded) await sleep(every);
    const { state } = await ledger.ask('knowledgebase_document_status', { document_key: slot.key });
    if (state === 'completed') return true;
    if (state === 'failed') throw new Error('Meko could not index the fix note.');
  }
  return false;
}

/**
 * Notes about other failures that look alike. Ideas to read, never a match: the answer to "is it mine?" does not use them.
 * Only the knowledge base is searched, because failure records that look alike explain nothing.
 */
export async function similarFixes(ledger, failure) {
  const r = await ledger.ask('context_search', { query: question(failure), force_source: 'knowledge_base', limit: 5 });
  // Meko on a computer also returns the shared causes here, as raw records. Each one has a note that says the same.
  const notes = (r.results?.knowledge_base ?? []).map((n) => String(n.chunk_text ?? '').trim()).filter((t) => t && !/^Record: \{/m.test(t));
  return { quality: r.match_quality ?? 'unknown', notes: r.match_quality === 'low' ? [] : notes.slice(0, 3) };
}

/** Searches that found nothing or only part of an answer, from Meko's own log. Only Meko Cloud keeps one. */
export async function gaps(ledger) {
  if (!ledger.meko.can('selflearning_query_log', 'band')) return [];
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const r = await ledger.askPlain('selflearning_query_log', { band: 'low,mid', last: '30d', page });
    rows.push(...r.rows);
    if (!r.has_more) break;
  }
  return [...Map.groupBy(rows, (r) => r.query).values()].map((same) => ({ id: same[0].id, query: same[0].query, band: same.some((r) => r.band === 'low') ? 'low' : same[0].band, times: same.length }));
}

/** The same list without the searches that found a strong match when Meko ran them again. */
export async function openGaps(ledger) {
  const list = await gaps(ledger); const closed = new Set();
  for (let page = 1; list.length && page <= 10; page++) {
    const r = await ledger.askPlain('selflearning_shortfalls', { todo_id: 'add_context', last: '30d', page });
    for (const s of r.searches) if (s.latest_run?.band === 'high') closed.add(s.query);
    if (!r.has_more) break;
  }
  return list.filter((g) => !closed.has(g.query));
}

/** Runs the searches again that asked for this same failure: line numbers and ports may differ, as everywhere else. Returns Meko's own before and after. */
export async function replayGaps(ledger, cause) {
  const same = normalise(question(cause));
  const mine = (await gaps(ledger)).filter((g) => normalise(g.query) === same);
  return pool(mine, 2, async (g) => {
    const r = await ledger.askPlain('selflearning_verify', { log_id: g.id });
    return { query: g.query, before: r.before?.band, after: r.after?.band };
  });
}
