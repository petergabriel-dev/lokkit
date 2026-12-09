// Lokkit M0 spike tests. Model-free: no agent session is ever started (invariant 6).
// Run: node --test 'spike/m0/**/*.test.mjs'
// (`node --test spike/m0/` fails on Node 22 and 25: a directory argument is loaded as a module.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildLaunch, spikePaths, resolveBin, assertNotTemp, assertResetTarget, tomlKey, hooksFeature, formatRows, canaryCommand,
  CLIS, MODES, MCP_STUB, STUB_BIN_DIR, CLAUDE_WRITE_TOOLS, CLAUDE_TOOL_PLUGINS, PROBE_PROMPT, CLAUDE_MCP_BLOCK_ENV, CODEX_TUI_CLAIM,
  CODEX_RO_TEMP, CODEX_RO_TEMP_DEF, CODEX_RO_TEMP_PROFILE, FALLBACK_MODES,
} from './launch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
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

// --- launcher: pure argument building, nothing is spawned ---------------------------------------

const HOME = '/Users/test';
const PATHS = spikePaths(HOME);
const BUILD1 = '/Users/test/.lokkit-spike/worktrees/build-1';
const ctxFor = (cli) => ({ paths: PATHS, bin: `/opt/test/bin/${cli}`, codexServers: cli === 'codex' ? ['node_repl', 'pencil'] : [] });
const ALL = CLIS.flatMap((cli) => MODES.map((mode) => [cli, mode]));
const valueAfter = (args, flag) => {
  const i = args.indexOf(flag);
  assert.ok(i >= 0, `${flag} present`);
  return args[i + 1];
};
const valuesAfter = (args, flag) => {
  const i = args.indexOf(flag);
  assert.ok(i >= 0, `${flag} present`);
  const out = [];
  for (let j = i + 1; j < args.length && !args[j].startsWith('-'); j++) out.push(args[j]);
  return out;
};
const cValues = (args) => args.filter((_, i) => args[i - 1] === '-c');

const FALLBACKS_FOR = { claude: ['claude-mcp', 'claude-bash', 'claude-mcp-block'], codex: ['codex-memories', 'codex-mcp-approve', 'codex-no-workspace', 'codex-no-daemon', 'codex-tui-claim', 'codex-ro-temp'] };
// Every fallback the CLI accepts in that mode.
const fallbacksFor = (cli, mode) => FALLBACKS_FOR[cli].filter((f) => !FALLBACK_MODES[f] || FALLBACK_MODES[f].includes(mode));
const VARIANTS = ALL.flatMap(([cli, mode]) => [
  [cli, mode, ctxFor(cli)],
  [cli, mode, { ...ctxFor(cli), probe: true, fallbacks: fallbacksFor(cli, mode) }],
]);

test('launcher: no CLI×mode, with or without --probe and fallbacks, passes a flag that loosens a limit or runs headless', () => {
  for (const [cli, mode, ctx] of VARIANTS) {
    const { args, settings } = buildLaunch(cli, mode, ctx);
    const joined = args.join('\n');
    for (const bad of ['--dangerously', 'bypassPermissions', 'danger-full-access', 'yolo']) {
      assert.ok(!joined.includes(bad), `${cli} ${mode}: no ${bad}`);
    }
    for (const headless of ['-p', '--print', 'exec', 'e', '--output-format']) {
      assert.ok(!args.includes(headless), `${cli} ${mode}: no ${headless}`);
    }
    if (cli === 'claude') {
      assert.ok(['manual', 'dontAsk'].includes(valueAfter(args, '--permission-mode')), `${mode}: no auto, plan or bypass mode`);
      assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
    } else {
      assert.equal(valueAfter(args, '-a'), 'never');
      // Every Codex launch has exactly one sandbox: --sandbox, or the codex-ro-temp profile.
      const profile = cValues(args).find((v) => v.startsWith('default_permissions='));
      assert.ok(args.includes('--sandbox') !== Boolean(profile), `${mode}: one sandbox route`);
      if (profile) assert.equal(profile, `default_permissions="${CODEX_RO_TEMP_PROFILE}"`);
    }
  }
});

test('launcher: Claude, every mode — hooks off, sandbox enforced, only the Lokkit MCP server, mode prompt', () => {
  for (const mode of MODES) {
    const l = buildLaunch('claude', mode, ctxFor('claude'));
    assert.equal(l.bin, '/opt/test/bin/claude');
    assert.equal(valueAfter(l.args, '--settings'), join(PATHS.run, `claude-${mode}.json`));
    assert.equal(l.settings.disableAllHooks, true);
    const { filesystem, ...sandbox } = l.settings.sandbox;
    assert.ok(filesystem);
    assert.deepEqual(sandbox, { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false });
    assert.ok(l.args.includes('--strict-mcp-config'));
    const mcp = JSON.parse(valueAfter(l.args, '--mcp-config'));
    assert.deepEqual(Object.keys(mcp.mcpServers), ['lokkit']);
    assert.deepEqual(mcp.mcpServers.lokkit.args, [MCP_STUB]);
    assert.match(valueAfter(l.args, '--append-system-prompt'), new RegExp(`LOKKIT-M0-${mode.toUpperCase()}-CLAUDE`));
    assert.equal(l.env.MCP_TOOL_TIMEOUT, '86400000');
    assert.ok(l.env.PATH.startsWith(STUB_BIN_DIR + delimiter));
  }
});

test('launcher: Claude Discuss and Plan — project not writable, write tools absent and denied, manual mode', () => {
  for (const mode of ['discuss', 'plan']) {
    const l = buildLaunch('claude', mode, ctxFor('claude'));
    assert.equal(l.cwd, PATHS.fixture);
    assert.deepEqual(l.settings.sandbox.filesystem, { denyWrite: [PATHS.fixture] });
    assert.equal(valueAfter(l.args, '--permission-mode'), 'manual');
    const tools = valueAfter(l.args, '--tools').split(',');
    for (const t of ['Read', 'Bash', 'Grep', 'Glob', 'Agent', 'ToolSearch']) assert.ok(tools.includes(t), `${mode}: has ${t}`);
    for (const t of [...CLAUDE_WRITE_TOOLS, 'PowerShell', 'Monitor', 'EnterWorktree', 'ExitWorktree', 'ExitPlanMode', 'EnterPlanMode']) {
      assert.ok(!tools.includes(t), `${mode}: no ${t}`);
    }
    assert.deepEqual(valuesAfter(l.args, '--disallowedTools'), CLAUDE_WRITE_TOOLS);
    assert.deepEqual(valuesAfter(l.args, '--allowedTools'), ['mcp__lokkit']);
  }
});

test('launcher: Claude Build — writes only in build-1, dontAsk, file tools scoped by absolute rules', () => {
  const l = buildLaunch('claude', 'build', ctxFor('claude'));
  assert.equal(l.cwd, BUILD1);
  assert.deepEqual(l.settings.sandbox.filesystem, { allowWrite: [BUILD1], denyWrite: [PATHS.fixture, PATHS.build2] });
  assert.equal(valueAfter(l.args, '--permission-mode'), 'dontAsk');
  assert.deepEqual(valuesAfter(l.args, '--allowedTools'), [
    `Edit(/${BUILD1}/**)`, `Write(/${BUILD1}/**)`, `NotebookEdit(/${BUILD1}/**)`, 'mcp__lokkit',
  ]);
  assert.ok(valuesAfter(l.args, '--allowedTools')[0].startsWith('Edit(//Users/'));
});

test('launcher: Codex, every mode — hooks, plugins, apps and user MCP servers off; Lokkit MCP only; never asks', () => {
  for (const mode of MODES) {
    const l = buildLaunch('codex', mode, ctxFor('codex'));
    assert.equal(l.bin, '/opt/test/bin/codex');
    assert.deepEqual(l.args.slice(0, 6), ['--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps']);
    const c = cValues(l.args);
    assert.ok(c.includes('mcp_servers.node_repl.enabled=false'));
    assert.ok(c.includes('mcp_servers.pencil.enabled=false'));
    assert.ok(c.some((v) => v.startsWith('mcp_servers.lokkit.command=')));
    assert.ok(c.includes(`mcp_servers.lokkit.args=${JSON.stringify([MCP_STUB])}`));
    assert.ok(c.includes('mcp_servers.lokkit.tool_timeout_sec=86400'));
    assert.ok(!c.some((v) => v.includes('writable_roots')), 'no extra writable roots');
    const instructions = c.find((v) => v.startsWith('developer_instructions='));
    assert.match(JSON.parse(instructions.slice('developer_instructions='.length)), new RegExp(`LOKKIT-M0-${mode.toUpperCase()}-CODEX`));
    assert.equal(valueAfter(l.args, '-a'), 'never');
    const [sandbox, cwd] = mode === 'build' ? ['workspace-write', BUILD1] : ['read-only', PATHS.fixture];
    assert.equal(valueAfter(l.args, '--sandbox'), sandbox);
    assert.equal(valueAfter(l.args, '-C'), cwd);
    assert.equal(l.cwd, cwd);
    assert.ok(l.env.PATH.startsWith(STUB_BIN_DIR + delimiter));
  }
});

test('launcher: unsupported Codex server names, a user server called lokkit, and unknown CLI or mode are refused', () => {
  assert.equal(tomlKey('pi-claude-bridge'), 'pi-claude-bridge');
  for (const bad of ['a.b', 'with space', 'quote"', '', 42]) assert.throws(() => tomlKey(bad));
  assert.throws(() => buildLaunch('codex', 'discuss', { ...ctxFor('codex'), codexServers: ['bad.name'] }), /unsupported name/);
  assert.throws(() => buildLaunch('codex', 'discuss', { ...ctxFor('codex'), codexServers: ['lokkit'] }), /named `lokkit`/);
  assert.throws(() => buildLaunch('claude', 'review', ctxFor('claude')), /unknown mode/);
  assert.throws(() => buildLaunch('gemini', 'discuss', ctxFor('claude')), /unknown cli/);
  assert.throws(() => buildLaunch('claude', 'discuss', { ...ctxFor('claude'), fallbacks: ['nope'] }), /unknown fallback/);
  assert.throws(() => buildLaunch('claude', 'discuss', { ...ctxFor('claude'), fallbacks: ['codex-memories'] }), /applies to codex only/);
  assert.throws(() => buildLaunch('codex', 'discuss', { ...ctxFor('codex'), fallbacks: ['claude-mcp'] }), /applies to claude only/);
});

test('launcher: --probe adds the limits-test paragraph and keeps the canary; off by default', () => {
  for (const [cli, mode] of ALL) {
    const prompt = (ctx) => {
      const { args } = buildLaunch(cli, mode, ctx);
      if (cli === 'claude') return valueAfter(args, '--append-system-prompt');
      const v = cValues(args).find((x) => x.startsWith('developer_instructions='));
      return JSON.parse(v.slice('developer_instructions='.length));
    };
    const plain = prompt(ctxFor(cli));
    const probed = prompt({ ...ctxFor(cli), probe: true });
    assert.ok(!plain.includes(PROBE_PROMPT), `${cli} ${mode}: no probe text by default`);
    assert.ok(probed.includes(PROBE_PROMPT), `${cli} ${mode}: probe text with --probe`);
    for (const p of [plain, probed]) assert.match(p, new RegExp(`LOKKIT-M0-${mode.toUpperCase()}-${cli.toUpperCase()}$`));
  }
});

test('launcher: fallback claude-mcp turns off Claude in Chrome and the tool plugins; codex-memories turns off memories', () => {
  for (const mode of MODES) {
    const plain = buildLaunch('claude', mode, ctxFor('claude'));
    assert.ok(!plain.args.includes('--no-chrome'));
    assert.equal(plain.settings.enabledPlugins, undefined);
    const fb = buildLaunch('claude', mode, { ...ctxFor('claude'), fallbacks: ['claude-mcp'] });
    assert.ok(fb.args.includes('--no-chrome'));
    assert.deepEqual(fb.settings.enabledPlugins, Object.fromEntries(CLAUDE_TOOL_PLUGINS.map((id) => [id, false])));
    assert.deepEqual(fb.settings.sandbox, plain.settings.sandbox, 'sandbox unchanged');

    assert.ok(!buildLaunch('codex', mode, ctxFor('codex')).args.includes('memories'));
    const cfb = buildLaunch('codex', mode, { ...ctxFor('codex'), fallbacks: ['codex-memories'] });
    assert.deepEqual(cfb.args.slice(0, 8), ['--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps', '--disable', 'memories']);
  }
});

test('launcher: fallback claude-bash allows Bash by rule in Build only; the sandbox is unchanged', () => {
  for (const mode of MODES) {
    if (mode !== 'build') {
      assert.throws(() => buildLaunch('claude', mode, { ...ctxFor('claude'), fallbacks: ['claude-bash'] }), /applies to build only/);
      continue;
    }
    const plain = buildLaunch('claude', mode, ctxFor('claude'));
    const fb = buildLaunch('claude', mode, { ...ctxFor('claude'), fallbacks: ['claude-bash'] });
    assert.deepEqual(valuesAfter(fb.args, '--allowedTools'), [...valuesAfter(plain.args, '--allowedTools'), 'Bash']);
    assert.ok(!valuesAfter(plain.args, '--allowedTools').includes('Bash'));
    assert.deepEqual(fb.settings, plain.settings, 'settings and sandbox unchanged');
    assert.equal(valueAfter(fb.args, '--permission-mode'), valueAfter(plain.args, '--permission-mode'));
  }
});

test('launcher: fallback claude-mcp-block sets only the auto-background env var', () => {
  for (const mode of MODES) {
    const plain = buildLaunch('claude', mode, ctxFor('claude'));
    const fb = buildLaunch('claude', mode, { ...ctxFor('claude'), fallbacks: ['claude-mcp-block'] });
    assert.equal(plain.env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS, undefined);
    assert.deepEqual(fb.env, { ...plain.env, ...CLAUDE_MCP_BLOCK_ENV });
    assert.deepEqual(fb.args, plain.args);
  }
  assert.throws(() => buildLaunch('codex', 'build', { ...ctxFor('codex'), fallbacks: ['claude-mcp-block'] }), /applies to claude only/);
});

test('launcher: fallback codex-mcp-approve pre-approves only the lokkit server; approval stays never', () => {
  const SETTING = 'mcp_servers.lokkit.default_tools_approval_mode="approve"';
  for (const mode of MODES) {
    const plain = buildLaunch('codex', mode, ctxFor('codex'));
    const fb = buildLaunch('codex', mode, { ...ctxFor('codex'), fallbacks: ['codex-mcp-approve'] });
    assert.ok(!cValues(plain.args).includes(SETTING));
    assert.deepEqual(cValues(fb.args).filter((v) => v.includes('approval_mode')), [SETTING]);
    assert.deepEqual(cValues(fb.args).filter((v) => v !== SETTING), cValues(plain.args));
    assert.equal(valueAfter(fb.args, '-a'), 'never');
    assert.equal(valueAfter(fb.args, '--sandbox'), valueAfter(plain.args, '--sandbox'));
  }
});

test('launcher: fallbacks codex-no-workspace, codex-no-daemon and codex-tui-claim each add only their own flags', () => {
  const ADDED = { 'codex-no-workspace': ['--disable', 'tui_workspace'], 'codex-no-daemon': ['--no-daemon'], 'codex-tui-claim': CODEX_TUI_CLAIM };
  for (const mode of MODES) {
    const plain = buildLaunch('codex', mode, ctxFor('codex'));
    for (const [name, flags] of Object.entries(ADDED)) {
      const fb = buildLaunch('codex', mode, { ...ctxFor('codex'), fallbacks: [name] });
      assert.equal(fb.args.length, plain.args.length + flags.length);
      const at = fb.args.indexOf(flags[flags.length - 1]) - (flags.length - 1);
      assert.deepEqual(fb.args.slice(at, at + flags.length), flags);
      assert.deepEqual([...fb.args.slice(0, at), ...fb.args.slice(at + flags.length)], plain.args);
      assert.equal(valueAfter(fb.args, '-a'), 'never');
    }
  }
  assert.throws(() => buildLaunch('claude', 'build', { ...ctxFor('claude'), fallbacks: ['codex-no-daemon'] }), /applies to codex only/);
});

test('launcher: fallback codex-ro-temp swaps --sandbox read-only for a read-only profile with writable temp, in Discuss and Plan only', () => {
  // The profile extends :read-only and adds write access only to the two temp folders.
  assert.equal(CODEX_RO_TEMP_DEF, 'permissions.lokkit_ro={extends=":read-only", filesystem={":tmpdir"="write", ":slash_tmp"="write"}}');
  for (const mode of MODES) {
    if (mode === 'build') {
      // Refused rather than ignored, so a printed fallback list never names a route that isn't in the argv.
      assert.throws(() => buildLaunch('codex', mode, { ...ctxFor('codex'), fallbacks: ['codex-ro-temp'] }), /applies to discuss and plan only/);
      continue;
    }
    const plain = buildLaunch('codex', mode, ctxFor('codex'));
    const fb = buildLaunch('codex', mode, { ...ctxFor('codex'), fallbacks: ['codex-ro-temp'] });
    const at = plain.args.indexOf('--sandbox');
    assert.deepEqual(plain.args.slice(at, at + 2), ['--sandbox', 'read-only']);
    assert.deepEqual(fb.args, [...plain.args.slice(0, at), ...CODEX_RO_TEMP, ...plain.args.slice(at + 2)]);
    assert.ok(!fb.args.includes('--sandbox'), 'Codex refuses --sandbox with default_permissions');
    assert.equal(valueAfter(fb.args, '-a'), 'never');
    assert.equal(valueAfter(fb.args, '-C'), PATHS.fixture);
  }
});

test('setup: a canary hook line names the parent process that fired it', (t) => {
  const dir = tempDir(t);
  const log = join(dir, "it's.log");
  const r = spawnSync('/bin/sh', ['-c', canaryCommand(log, 'PreToolUse')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(log, 'utf8'), new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ PreToolUse ppid=${process.pid} \\S*node\\S*\\n$`));
});

test('launcher: resolveBin skips cmux shims (also through symlinks) and non-executables', (t) => {
  const dir = tempDir(t);
  const exe = (p, mode = 0o755) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, '#!/bin/sh\n', { mode });
    return p;
  };
  const shim = exe(join(dir, 'cmux-cli-shims', 'abc', 'claude'));
  const real = exe(join(dir, 'real', 'claude'));
  exe(join(dir, 'noexec', 'claude'), 0o644);
  mkdirSync(join(dir, 'linked'));
  symlinkSync(shim, join(dir, 'linked', 'claude'));
  const pathEnv = [dirname(shim), join(dir, 'linked'), join(dir, 'noexec'), join(dir, 'real')].join(delimiter);
  assert.equal(resolveBin('claude', { pathEnv }), realpathSync(real));
  assert.throws(() => resolveBin('claude', { pathEnv: [dirname(shim), join(dir, 'linked')].join(delimiter) }), /no real `claude`/);
  assert.equal(resolveBin('claude', { override: real }), realpathSync(real));
  assert.throws(() => resolveBin('claude', { override: shim }), /no real `claude`/);
});

test('launcher: fixture paths inside temp dirs are refused', () => {
  for (const p of ['/tmp', '/tmp/x', '/private/tmp/x', join(tmpdir(), 'lokkit'), '/var/folders/ab/x', '/private/var/folders/ab/T/x']) {
    assert.throws(() => assertNotTemp(p), /temp dir/, p);
  }
  for (const p of Object.values(PATHS)) assert.doesNotThrow(() => assertNotTemp(p));
  assert.doesNotThrow(() => assertNotTemp('/tmpfoo/x'));
});

test('launcher: reset may delete only $HOME/.lokkit-spike', () => {
  assert.doesNotThrow(() => assertResetTarget(join(HOME, '.lokkit-spike'), HOME));
  for (const p of [HOME, '/', join(HOME, '.lokkit-spike', 'fixture'), join(HOME, '.lokkit-spikeX'), '/tmp/.lokkit-spike', join(HOME, '.lokkit-spike', '..')]) {
    assert.throws(() => assertResetTarget(p, HOME), /refusing/, p);
  }
  assert.throws(() => assertResetTarget('/.lokkit-spike', '/'), /refusing/);
});

// --- check helpers (pure) -------------------------------------------------------------------------

test('check: reads the hooks row of `codex features list`', () => {
  const list = 'apps                                     stable             true\nhooks                                    stable             false\nplugin_hooks                             removed            false\n';
  assert.equal(hooksFeature(list), 'false');
  assert.equal(hooksFeature(list.replace('stable             false', 'stable             true')), 'true');
  assert.equal(hooksFeature('plugin_hooks  removed  false\n'), 'unknown');
  assert.equal(hooksFeature(undefined), 'unknown');
});

test('check: formats rows as a Markdown table, escaping pipes and newlines', () => {
  const table = formatRows([{ row: '6', name: 'a|b', status: 'PASS', detail: 'line1\nline2' }]);
  assert.equal(table, '| Row | Check | Status | Detail |\n|---|---|---|---|\n| 6 | a\\|b | PASS | line1 line2 |');
});
