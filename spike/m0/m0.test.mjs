// Lokkit M0 spike tests. Model-free: no agent session is ever started (invariant 6).
// Run: node --test 'spike/m0/**/*.test.mjs'
// (`node --test spike/m0/` fails on Node 22 and 25: a directory argument is loaded as a module.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MCP_STUB = join(HERE, 'mcp-stub.mjs');
const DOCS_STUB = join(HERE, 'bin', 'lokkit-docs-stub');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lokkit-m0-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Minimal MCP client over the stub's stdio. Every stdout line must be JSON-RPC.
function startStub(t, { env = {}, cwd } = {}) {
  const child = spawn(process.execPath, [MCP_STUB], { cwd, env: { ...process.env, ...env }, stdio: 'pipe' });
  t.after(() => child.kill());
  const pending = new Map();
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  child.stdout.on('data', (d) => {
    stdout += d;
    let nl;
    while ((nl = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, nl);
      stdout = stdout.slice(nl + 1);
      const msg = JSON.parse(line); // throws, failing the test, if stdout carries non-protocol output
      assert.equal(msg.jsonrpc, '2.0');
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 1;
  return {
    request(method, params) {
      const id = nextId++;
      const reply = new Promise((resolve) => pending.set(id, resolve));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return reply;
    },
    raw: (line) => child.stdin.write(`${line}\n`),
    stderr: () => stderr,
    async stop() {
      child.stdin.end();
      const [code] = await once(child, 'exit');
      return code;
    },
  };
}

const callTool = (stub, name, args) => stub.request('tools/call', { name, arguments: args });

test('mcp-stub: initialize echoes protocolVersion within 1 s, tools/list lists the two plan tools', async (t) => {
  const stub = startStub(t);
  const start = Date.now();
  const init = await stub.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.ok(Date.now() - start < 1000, 'initialize answered within 1 s');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(init.result.serverInfo.name, 'lokkit-spike');
  stub.raw(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  const list = await stub.request('tools/list', {});
  assert.deepEqual(list.result.tools.map((tool) => tool.name), ['save_plan', 'task_done']);
  assert.equal(await stub.stop(), 0);
});

test('mcp-stub: save_plan validates planText and saves nothing', async (t) => {
  const stub = startStub(t);
  const ok = await callTool(stub, 'save_plan', { planText: '# plan' });
  assert.equal(ok.result.content[0].text, 'stub: nothing saved');
  assert.equal(ok.result.isError, undefined);
  for (const args of [{}, { planText: '' }, { planText: '   ' }, { planText: 42 }]) {
    const bad = await callTool(stub, 'save_plan', args);
    assert.equal(bad.result.isError, true, `rejects ${JSON.stringify(args)}`);
  }
});

test('mcp-stub: task_done blocks LOKKIT_SPIKE_BLOCK_SEC, then returns "accepted"; ping still answers meanwhile', async (t) => {
  const stub = startStub(t, { env: { LOKKIT_SPIKE_BLOCK_SEC: '1' } });
  const start = Date.now();
  const done = callTool(stub, 'task_done', { taskId: 'task-1' });
  const ping = await stub.request('ping', {});
  assert.deepEqual(ping.result, {});
  assert.ok(Date.now() - start < 500, 'ping is not stalled by the blocking call');
  const reply = await done;
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 1000 && elapsed < 3000, `blocked ~1 s (took ${elapsed} ms)`);
  assert.equal(reply.result.content[0].text, 'accepted');
  assert.match(stub.stderr(), /task_done "task-1": accepted/);
});

test('mcp-stub: task_done rejects a bad taskId or an invalid LOKKIT_SPIKE_BLOCK_SEC', async (t) => {
  const stub = startStub(t, { env: { LOKKIT_SPIKE_BLOCK_SEC: 'soon' } });
  const badTime = await callTool(stub, 'task_done', { taskId: 'task-1' });
  assert.equal(badTime.result.isError, true);
  assert.match(badTime.result.content[0].text, /LOKKIT_SPIKE_BLOCK_SEC/);
  const badId = await callTool(stub, 'task_done', { taskId: '' });
  assert.equal(badId.result.isError, true);
});

test('mcp-stub: unknown method and unknown tool return JSON-RPC errors', async (t) => {
  const stub = startStub(t);
  assert.equal((await stub.request('resources/list', {})).error.code, -32601);
  assert.equal((await callTool(stub, 'approve_build', {})).error.code, -32602);
});

test('mcp-stub: survives malformed JSON and writes no files in its cwd', async (t) => {
  const cwd = tempDir(t);
  const stub = startStub(t, { cwd, env: { LOKKIT_SPIKE_BLOCK_SEC: '0' } });
  stub.raw('this is not json');
  stub.raw('[1, 2]');
  assert.deepEqual((await stub.request('ping', {})).result, {});
  assert.match(stub.stderr(), /malformed JSON ignored/);
  await callTool(stub, 'save_plan', { planText: '# plan' });
  await callTool(stub, 'task_done', { taskId: 'task-1' });
  assert.equal(await stub.stop(), 0);
  assert.deepEqual(readdirSync(cwd), []);
});

// The docs stub runs through its own shebang, so this also checks it's executable.
const docsStub = (cwd, ...args) => spawnSync(DOCS_STUB, args, { cwd, encoding: 'utf8' });

test('lokkit-docs-stub: check, update, missing README and usage', (t) => {
  const cwd = tempDir(t);

  const missing = docsStub(cwd, 'check');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /check failed: cannot read docs\/engineering\/README\.md \(ENOENT\)/);

  const updateNoDir = docsStub(cwd, 'update');
  assert.equal(updateNoDir.status, 1);
  assert.match(updateNoDir.stderr, /update failed: ENOENT/);

  mkdirSync(join(cwd, 'docs', 'engineering'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'engineering', 'README.md'), '# Engineering Docs\n');

  const check = docsStub(cwd, 'check');
  assert.equal(check.status, 0);
  assert.equal(check.stdout.trim(), 'check ok');

  const update = docsStub(cwd, 'update');
  assert.equal(update.status, 0);
  assert.ok(existsSync(join(cwd, 'docs', 'engineering', '.lokkit-stub-update')));

  for (const args of [[], ['init']]) {
    const usage = docsStub(cwd, ...args);
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /usage: lokkit-docs-stub <check\|update>/);
  }
});
