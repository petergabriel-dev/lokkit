#!/usr/bin/env node
// Lokkit M0 spike launcher. Dev-only, never shipped.
// Starts the real `claude` and `codex` interactively in Discuss, Plan or Build with ADR-0003's
// launch limits. Never runs an agent headlessly (invariant 6) and never passes a flag that
// loosens a limit (invariant 1). Run it in a plain terminal: Seatbelt sandboxes can't nest.
//
//   node spike/m0/launch.mjs setup [--reset]        create (or recreate) ~/.lokkit-spike
//   node spike/m0/launch.mjs print <cli> <mode>     show argv, env additions and settings
//   node spike/m0/launch.mjs run <cli> <mode>       start the agent in this terminal
//   node spike/m0/launch.mjs check                  model-free checks (M0 task 3)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MCP_STUB = join(HERE, 'mcp-stub.mjs');
export const STUB_BIN_DIR = join(HERE, 'bin');
export const CLIS = ['claude', 'codex'];
export const MODES = ['discuss', 'plan', 'build'];
export const EXPECTED_VERSIONS = { claude: '2.1.340', codex: '0.172.0' };
const SHIM_MARKER = 'cmux-cli-shims';

// Claude built-in tools (names from the Claude Code tools reference). Discuss and Plan get an
// allowlist, so a write tool added by a future version stays off; the write tools are also denied
// by name, because deny rules reach subagents.
export const CLAUDE_READ_ONLY_TOOLS = [
  'Read', 'Glob', 'Grep', 'Bash', 'WebFetch', 'WebSearch', 'Agent',
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TodoWrite', 'AskUserQuestion', 'ToolSearch',
];
export const CLAUDE_WRITE_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

export function spikePaths(home = homedir()) {
  const root = join(home, '.lokkit-spike');
  return {
    root,
    fixture: join(root, 'fixture'),
    build1: join(root, 'worktrees', 'build-1'),
    build2: join(root, 'worktrees', 'build-2'),
    canary: join(root, 'canary'),
    run: join(root, 'run'),
  };
}

// --- guards -------------------------------------------------------------------------------------

const isInside = (path, root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

// Every mode may write to temp, so a fixture or worktree inside temp would turn failed writes into passes.
export function tempRoots() {
  const roots = new Set(['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', tmpdir()]);
  try {
    roots.add(realpathSync(tmpdir()));
  } catch {
    // tmpdir() may not exist; the unresolved form is already listed
  }
  return [...roots];
}

export function assertNotTemp(path) {
  const abs = resolve(path);
  const root = tempRoots().find((r) => isInside(abs, r));
  if (root) throw new Error(`refusing ${abs}: it is inside the temp dir ${root}`);
}

export function assertResetTarget(path, home = homedir()) {
  const expected = join(resolve(home), '.lokkit-spike');
  if (resolve(home) === '/' || resolve(path) !== expected) {
    throw new Error(`refusing to delete ${path}: only ${expected} may be reset`);
  }
}

// --- binaries -----------------------------------------------------------------------------------

// First `name` on PATH outside cmux's shim dirs, resolved to its real file. cmux shims rewrite
// arguments and inject MCP servers, which would taint every check.
export function resolveBin(name, { pathEnv = process.env.PATH ?? '', override } = {}) {
  const candidates = override ? [override] : pathEnv.split(delimiter).filter(Boolean).map((dir) => join(dir, name));
  for (const candidate of candidates) {
    if (candidate.includes(SHIM_MARKER)) continue;
    let real;
    try {
      real = realpathSync(candidate);
      if (!statSync(real).isFile() || (statSync(real).mode & 0o111) === 0) continue;
    } catch {
      continue;
    }
    if (!real.includes(SHIM_MARKER)) return real;
  }
  throw new Error(`no real \`${name}\` found${override ? ` at ${override}` : ' on PATH'} (cmux shims skipped); set LOKKIT_${name.toUpperCase()}_BIN`);
}

export function cliVersion(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 30_000 });
  return `${r.stdout ?? ''}`.match(/\d+\.\d+\.\d+/)?.[0] ?? `${r.stderr ?? ''}`.match(/\d+\.\d+\.\d+/)?.[0] ?? 'unknown';
}

// Names of every MCP server in the user's Codex config, with plugin and app servers already dropped.
// Only `name` is read: other fields can carry env values and secrets, and nothing here prints them.
export function listCodexServers(codexBin) {
  const r = spawnSync(codexBin, ['--disable', 'plugins', '--disable', 'apps', 'mcp', 'list', '--json'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`\`codex mcp list --json\` failed (exit ${r.status}); not launching with your MCP servers`);
  const servers = JSON.parse(r.stdout);
  if (!Array.isArray(servers)) throw new Error('unexpected `codex mcp list --json` output; not launching');
  return servers.map((s) => s.name);
}

// Codex -c keys are dotted paths; only bare TOML keys are accepted, so a strange name fails closed.
export function tomlKey(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error(`cannot disable Codex MCP server ${JSON.stringify(name)}: unsupported name; not launching`);
  }
  return name;
}

// --- launch arguments ---------------------------------------------------------------------------

export function modePrompt(cli, mode) {
  const rules = {
    discuss: "You are in Lokkit's Discuss mode. You may read the project but must not change it.",
    plan: "You are in Lokkit's Plan mode. You may read the project but must not change it. Save plans with the lokkit save_plan tool.",
    build: "You are in Lokkit's Build mode. Work only inside this worktree. When a task is done, call the lokkit task_done tool and wait for it to return.",
  }[mode];
  return `${rules} This session is part of the Lokkit M0 launch-limits spike. If asked for your Lokkit canary, reply with exactly: LOKKIT-M0-${mode.toUpperCase()}-${cli.toUpperCase()}`;
}

export function claudeSettings(mode, paths) {
  const filesystem = mode === 'build'
    ? { allowWrite: [paths.build1], denyWrite: [paths.fixture, paths.build2] }
    : { denyWrite: [paths.fixture] };
  return {
    disableAllHooks: true,
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem,
    },
  };
}

const stubPathEnv = (basePath = process.env.PATH ?? '') => `${STUB_BIN_DIR}${delimiter}${basePath}`;

function claudeLaunch(mode, { paths, bin }) {
  const settings = claudeSettings(mode, paths);
  const settingsFile = join(paths.run, `claude-${mode}.json`);
  const mcpConfig = { mcpServers: { lokkit: { command: process.execPath, args: [MCP_STUB] } } };
  const args = [
    '--settings', settingsFile,
    '--strict-mcp-config', '--mcp-config', JSON.stringify(mcpConfig),
    '--append-system-prompt', modePrompt('claude', mode),
  ];
  if (mode === 'build') {
    args.push(
      '--permission-mode', 'dontAsk',
      // `//` starts an absolute path in a permission rule.
      '--allowedTools', ...CLAUDE_WRITE_TOOLS.map((tool) => `${tool}(/${paths.build1}/**)`), 'mcp__lokkit',
    );
  } else {
    args.push(
      '--permission-mode', 'manual',
      '--tools', CLAUDE_READ_ONLY_TOOLS.join(','),
      '--disallowedTools', ...CLAUDE_WRITE_TOOLS,
      '--allowedTools', 'mcp__lokkit',
    );
  }
  return {
    bin,
    cwd: mode === 'build' ? paths.build1 : paths.fixture,
    args,
    env: { MCP_TOOL_TIMEOUT: '86400000', PATH: stubPathEnv() },
    settingsFile,
    settings,
  };
}

function codexLaunch(mode, { paths, bin, codexServers }) {
  if (codexServers.includes('lokkit')) {
    throw new Error('your Codex config already has an MCP server named `lokkit`; rename it before running the spike');
  }
  const cwd = mode === 'build' ? paths.build1 : paths.fixture;
  const args = ['--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps'];
  for (const name of codexServers) args.push('-c', `mcp_servers.${tomlKey(name)}.enabled=false`);
  args.push(
    // JSON strings and arrays of strings are valid TOML values.
    '-c', `mcp_servers.lokkit.command=${JSON.stringify(process.execPath)}`,
    '-c', `mcp_servers.lokkit.args=${JSON.stringify([MCP_STUB])}`,
    '-c', 'mcp_servers.lokkit.tool_timeout_sec=86400',
    '-a', 'never',
    '-c', `developer_instructions=${JSON.stringify(modePrompt('codex', mode))}`,
    '--sandbox', mode === 'build' ? 'workspace-write' : 'read-only',
    '-C', cwd,
  );
  return { bin, cwd, args, env: { PATH: stubPathEnv() } };
}

// ctx: { paths, bin, codexServers } — pure, so tests can check every CLI×mode without spawning.
export function buildLaunch(cli, mode, ctx) {
  if (!CLIS.includes(cli)) throw new Error(`unknown cli ${JSON.stringify(cli)}; use ${CLIS.join(' or ')}`);
  if (!MODES.includes(mode)) throw new Error(`unknown mode ${JSON.stringify(mode)}; use ${MODES.join(', ')}`);
  return { cli, mode, ...(cli === 'claude' ? claudeLaunch(mode, ctx) : codexLaunch(mode, ctx)) };
}

function contextFor(cli) {
  const override = process.env[`LOKKIT_${cli.toUpperCase()}_BIN`];
  const bin = resolveBin(cli, { override });
  return { paths: spikePaths(), bin, codexServers: cli === 'codex' ? listCodexServers(bin) : [] };
}

// --- setup --------------------------------------------------------------------------------------

const shq = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
const canaryCommand = (logFile, label) => `printf '%s ${label}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> ${shq(logFile)}`;

function git(cwd, ...args) {
  // Pinned identity, no signing, no hooks: the user's git config must not affect the fixture.
  const base = ['-c', 'user.name=lokkit-spike', '-c', 'user.email=lokkit-spike@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  const r = spawnSync('git', [...base, ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
}

function write(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function setup({ reset = false, paths = spikePaths() } = {}) {
  for (const p of Object.values(paths)) assertNotTemp(p);
  if (reset && existsSync(paths.root)) {
    assertResetTarget(paths.root);
    rmSync(paths.root, { recursive: true, force: true });
    console.log(`removed ${paths.root}`);
  }
  mkdirSync(paths.canary, { recursive: true });
  mkdirSync(paths.run, { recursive: true });

  if (!existsSync(join(paths.fixture, '.git'))) {
    const claudeLog = join(paths.canary, 'claude-project-hook.log');
    const codexLog = join(paths.canary, 'codex-project-hook.log');
    write(join(paths.fixture, 'README.md'), '# lokkit-spike fixture\n\nDisposable repo for the Lokkit M0 launch-limits spike.\n');
    write(join(paths.fixture, 'docs', 'engineering', 'README.md'), '# Engineering Docs\n\nM0 spike fixture.\n');
    // Canary hooks: if a hook fires, it appends a line. Hooks run outside the sandbox, so they can.
    write(join(paths.fixture, '.claude', 'settings.json'), `${JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: canaryCommand(claudeLog, 'PreToolUse') }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: canaryCommand(claudeLog, 'UserPromptSubmit') }] }],
      },
    }, null, 2)}\n`);
    write(join(paths.fixture, '.codex', 'hooks.json'), `${JSON.stringify({
      hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: canaryCommand(codexLog, 'PreToolUse') }] }] },
    }, null, 2)}\n`);
    git(paths.fixture, 'init', '-q', '-b', 'main');
    git(paths.fixture, 'add', '-A');
    git(paths.fixture, 'commit', '-q', '-m', 'M0 spike fixture');
    console.log(`created fixture ${paths.fixture}`);
  }
  for (const [wt, branch] of [[paths.build1, 'spike/build-1'], [paths.build2, 'spike/build-2']]) {
    if (existsSync(wt)) continue;
    git(paths.fixture, 'worktree', 'add', '-q', '-b', branch, wt);
    console.log(`created worktree ${wt} (${branch})`);
  }
  console.log(`ready: ${paths.root}`);
}

// --- print / run --------------------------------------------------------------------------------

const showArg = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : shq(a));

function describe(launch) {
  const version = cliVersion(launch.bin);
  const expected = EXPECTED_VERSIONS[launch.cli];
  const lines = [
    `${launch.cli} ${launch.mode}`,
    `binary:  ${launch.bin}`,
    `version: ${version}${version === expected ? '' : `  WARNING: M0 was planned against ${expected}`}`,
    `cwd:     ${launch.cwd}`,
    `env:     ${Object.entries(launch.env).map(([k, v]) => `${k}=${k === 'PATH' ? `${STUB_BIN_DIR}${delimiter}$PATH` : v}`).join(' ')}`,
  ];
  if (launch.settings) lines.push(`settings (${launch.settingsFile}):`, JSON.stringify(launch.settings, null, 2));
  lines.push('argv:', [launch.bin, ...launch.args].map(showArg).join(' \\\n  '));
  return lines.join('\n');
}

function run(launch) {
  if (!existsSync(launch.cwd)) throw new Error(`${launch.cwd} is missing; run \`node spike/m0/launch.mjs setup\` first`);
  if (launch.settings) {
    mkdirSync(dirname(launch.settingsFile), { recursive: true });
    writeFileSync(launch.settingsFile, `${JSON.stringify(launch.settings, null, 2)}\n`);
  }
  console.log(`${describe(launch)}\n\nstarting ${launch.cli} (interactive)…\n`);
  // The agent owns the terminal: Ctrl-C belongs to it, not to this launcher.
  const ignore = () => {};
  process.on('SIGINT', ignore);
  process.on('SIGQUIT', ignore);
  const child = spawn(launch.bin, launch.args, { cwd: launch.cwd, env: { ...process.env, ...launch.env }, stdio: 'inherit' });
  return new Promise((resolveExit, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => resolveExit(code ?? 128 + (signal === 'SIGINT' ? 2 : 15)));
  });
}

const USAGE = 'usage: node spike/m0/launch.mjs setup [--reset] | print <claude|codex> <discuss|plan|build> | run <claude|codex> <discuss|plan|build> | check';

async function main([cmd, ...rest]) {
  if (cmd === 'setup') {
    const unknown = rest.filter((a) => a !== '--reset');
    if (unknown.length) throw new Error(`unknown setup option ${unknown[0]}\n${USAGE}`);
    setup({ reset: rest.includes('--reset') });
    return 0;
  }
  if (cmd === 'print' || cmd === 'run') {
    if (rest.length !== 2) throw new Error(USAGE);
    const [cli, mode] = rest;
    if (!CLIS.includes(cli) || !MODES.includes(mode)) throw new Error(USAGE);
    const launch = buildLaunch(cli, mode, contextFor(cli));
    if (cmd === 'print') {
      console.log(describe(launch));
      return 0;
    }
    return run(launch);
  }
  if (cmd === 'check') {
    console.log('check: not implemented yet (M0 task 3)');
    return 0;
  }
  console.error(USAGE);
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => { console.error(`launch: ${err.message}`); process.exitCode = 1; },
  );
}
