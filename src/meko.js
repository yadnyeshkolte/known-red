// Small MCP-over-HTTP client. Works with Meko Cloud and with Meko on this computer.
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CLOUD = 'https://mcp.mekodata.ai/mcp';
export const LOCAL = 'http://127.0.0.1:7777/mcp';
const READS = /^(memory_get_all|memory_get_by_id|memory_search|datapack_list|artifact_get)$/; // safe to send twice
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function settings({ local = false } = {}) {
  const url = local ? LOCAL : process.env.MEKO_MCP_URL || CLOUD;
  const isLocal = ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
  const file = join(homedir(), '.meko', 'client.token');
  const token = isLocal ? (existsSync(file) ? readFileSync(file, 'utf8').trim() : '') : process.env.MEKO_API_KEY?.trim();
  if (!token) {
    throw new Error(isLocal ? 'Meko is not set up on this computer. Run "meko start" first.' : 'MEKO_API_KEY is empty. Add your key to .env, or use --local.');
  }
  return { url, token, isLocal };
}

export class Meko {
  /** patient: how often to wait when Meko says that this key asked too much. Not for an agent's question, which must not hang for a minute. */
  constructor({ url, token, fetch: f = fetch, patient = 0 }) {
    Object.assign(this, { url, token, fetch: f, patient, id: 0, session: null, wait: 1000 });
  }

  async connect() {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'known-red', version: '0.1.0' } });
    await this.rpc('notifications/initialized', undefined, true);
    const { tools } = await this.rpc('tools/list', {});
    this.tools = new Map(tools.map((t) => [t.name, t]));
    // Cloud wants metadata as a JSON string, Meko on a computer takes an object.
    this.metaAsText = JSON.stringify(this.tools.get('memory_add')?.inputSchema?.properties?.metadata ?? {}).includes('"string"');
    return this;
  }

  async rpc(method, params, note = false) {
    const headers = {
      Authorization: `Bearer ${this.token}`,
      'User-Agent': 'known-red/0.1',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.session) headers['Mcp-Session-Id'] = this.session;
    const body = JSON.stringify({ jsonrpc: '2.0', method, ...(params && { params }), ...(!note && { id: ++this.id }) });
    const again = method !== 'tools/call' || READS.test(params.name);
    let res;
    for (let tries = 0; ; tries++) {
      try {
        res = await this.fetch(this.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(45_000) });
      } catch (e) {
        if (e.name === 'TimeoutError') throw new Error(`Meko did not answer ${method} within 45 seconds.`);
        if (again && tries < 2 && this.url !== LOCAL) { await sleep(this.wait * 2 ** tries); continue; } // the connection dropped
        throw new Error(this.url === LOCAL ? 'Cannot reach Meko on this computer. Run "meko start" first.' : `Cannot reach Meko at ${new URL(this.url).host}. Check your connection.`);
      }
      if (res.status !== 429 || tries === 3) break; // 429 means the call was not run, so it is safe to send again
      await sleep(1000 * 2 ** tries);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`Meko answered ${res.status} to ${method}: ${text.slice(0, 300).replaceAll(this.token, '<key>')}`);
    this.session = res.headers.get('mcp-session-id') ?? this.session;
    if (note || !text.trim()) return null;
    const data = text.trimStart().startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data:')).at(-1).slice(5);
    const msg = JSON.parse(data);
    if (msg.error) throw new Error(`Meko refused ${method}: ${msg.error.message}`);
    return msg.result;
  }

  /** Sends a file to the address Meko gave out for it. The key is never sent there. */
  async upload({ url, fields }, bytes) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', new Blob([bytes], { type: 'text/markdown' }), 'note.md');
    const res = await this.fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(45_000) });
    if (!res.ok) throw new Error(`The file store answered ${res.status}.`);
  }

  can(tool, argument) { return Boolean(this.tools.get(tool)?.inputSchema?.properties?.[argument]); }

  async call(name, args, tries = 0) {
    const r = await this.rpc('tools/call', { name, arguments: args });
    const text = (r.content ?? []).map((c) => c.text ?? '').join('\n');
    if (r.isError) throw new Error(`${name}: ${text.slice(0, 300)}`);
    let out;
    try { out = JSON.parse(text); } catch { throw new Error(`${name}: ${text.slice(0, 300)}`); }
    const later = out?.error && /too many requests.*retry after (\d+) ?s/i.exec(out.detail ?? ''); // sent as a normal answer, not as a 429
    if (later && tries < this.patient) { await sleep((Number(later[1]) + 1) * this.wait); return this.call(name, args, tries + 1); }
    if (out?.error) throw new Error(`${name}: ${out.detail ?? out.error}`);
    return out;
  }
}
