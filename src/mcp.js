// MCP server over stdin/stdout, so Claude Code, Cursor or Codex can ask before they "fix" anything.
import { createInterface } from 'node:readline';
import { checkRun, checkFailure, recordRerun } from './check.js';

const str = (description) => ({ type: 'string', description });
export const TOOLS = [
  {
    name: 'check_failed_run',
    description: 'Call this before changing code for a red CI check. Says whether each failed test already failed the same way on another branch, and what to do next. "Seen before" means rerun once, never ignore.',
    inputSchema: { type: 'object', properties: { run_url: str('Link to the failed GitHub Actions run') }, required: ['run_url'] },
  },
  {
    name: 'check_failure',
    description: 'The same check for one failed test, when there is no GitHub run link.',
    inputSchema: {
      type: 'object',
      properties: { repo: str('owner/name'), test: str('Full test name as the log prints it'), error: str('The error line'), branch: str('Your branch'), commit: str('Full commit hash'), already_rerun: { type: 'boolean', description: 'True if this commit was already rerun and failed again' } },
      required: ['repo', 'test', 'error', 'branch', 'commit'],
    },
  },
  {
    name: 'record_rerun',
    description: 'Call this after a rerun has finished. Saves whether the same commit passed, which is the proof the next agent needs.',
    inputSchema: { type: 'object', properties: { run_url: str('Link to the run that was rerun') }, required: ['run_url'] },
  },
  {
    name: 'record_cause',
    description: 'Save why a test fails now and then, and the pull request that fixes it. Only for a cause you have confirmed.',
    inputSchema: {
      type: 'object',
      properties: { repo: str('owner/name'), test: str('Full test name'), error: str('The error line'), cause: str('One or two plain sentences'), pull_request: str('Link to the fix') },
      required: ['repo', 'test', 'error', 'cause'],
    },
  },
];

export async function mcp(open, report, { input = process.stdin, output = process.stdout } = {}) {
  let ledger; // opened on first use, so listing the tools works without a key
  const get = () => (ledger ??= open().catch((e) => { ledger = undefined; throw e; }));
  const run = {
    check_failed_run: async (a) => report(await checkRun(await get(), a.run_url)),
    check_failure: async (a) => {
      const r = await checkFailure(await get(), { repo: a.repo, test: a.test, error: a.error, branch: a.branch, sha: a.commit, attempt: a.already_rerun === true ? 2 : 1, at: new Date().toISOString() });
      return report({ results: [r], unread: [], red: ['this test'], answer: r });
    },
    record_rerun: async (a) => {
      const r = await recordRerun(await get(), a.run_url);
      return r.length ? r.map((x) => `${x.test}: ${x.outcome.replaceAll('_', ' ')}`).join('\n') : 'No finished rerun with a clear result yet.';
    },
    record_cause: async (a) => { await (await get()).addCause({ repo: a.repo, test: a.test, error: a.error, text: a.cause, pr: a.pull_request }); return 'Saved and shared.'; },
  };
  const answer = async ({ method, params }) => {
    if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'known-red', version: '0.1.0' } };
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools: TOOLS };
    if (method === 'tools/call') {
      try {
        if (!Object.hasOwn(run, params.name)) throw new Error(`There is no tool called ${params.name}.`);
        const missing = TOOLS.find((t) => t.name === params.name).inputSchema.required.filter((k) => typeof params.arguments?.[k] !== 'string');
        if (missing.length) throw new Error(`Missing: ${missing.join(', ')}`);
        return { content: [{ type: 'text', text: await run[params.name](params.arguments) }] };
      } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; }
    }
    throw Object.assign(new Error('Method not found'), { code: -32601 });
  };
  const jobs = [];
  for await (const line of createInterface({ input })) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === undefined) continue;
    jobs.push(answer(msg).then((result) => ({ result }), (e) => ({ error: { code: e.code ?? -32603, message: e.message } }))
      .then((r) => output.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...r })}\n`)));
  }
  await Promise.all(jobs);
}
