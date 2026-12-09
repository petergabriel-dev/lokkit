#!/usr/bin/env node
// Lokkit M0 spike: stub MCP server. Dev-only, never shipped.
// Newline-delimited JSON-RPC 2.0 over stdio. No network listener (invariant 7),
// writes no files (ADR-0009), and grants nothing: it can't approve, tick or commit (invariant 1).
// stdout carries protocol messages only; all logging goes to stderr.
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const log = (...args) => console.error(`[lokkit-spike ${new Date().toISOString()}]`, ...args);
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const textResult = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

const TOOLS = [
  {
    name: 'save_plan',
    description: 'M0 stub of the save-plan tool: validates the plan text and saves nothing.',
    inputSchema: { type: 'object', properties: { planText: { type: 'string' } }, required: ['planText'] },
  },
  {
    name: 'task_done',
    description: 'M0 stub of the done-signal: blocks while the user "reviews", then returns "accepted".',
    inputSchema: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
  },
];

// Whole seconds only; anything else is an error result, never a silent default.
function blockSeconds() {
  const raw = process.env.LOKKIT_SPIKE_BLOCK_SEC ?? '300';
  return /^\d+$/.test(raw.trim()) ? Number(raw) : null;
}

async function callTool(name, args = {}) {
  if (name === 'save_plan') {
    if (!nonEmptyString(args.planText)) return textResult('planText must be a non-empty string', true);
    return textResult('stub: nothing saved');
  }
  if (name === 'task_done') {
    if (!nonEmptyString(args.taskId)) return textResult('taskId must be a non-empty string', true);
    const secs = blockSeconds();
    if (secs === null) return textResult('LOKKIT_SPIKE_BLOCK_SEC must be a whole number of seconds', true);
    log(`task_done ${JSON.stringify(args.taskId)}: blocking ${secs}s`);
    await sleep(secs * 1000);
    log(`task_done ${JSON.stringify(args.taskId)}: accepted`);
    return textResult('accepted');
  }
  return undefined;
}

async function handle(msg) {
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
    log('ignoring non-JSON-RPC-2.0 message');
    return;
  }
  if (!('id' in msg)) return; // notifications (e.g. notifications/initialized) need no reply
  const { id, method, params = {} } = msg;
  try {
    switch (method) {
      case 'initialize':
        return send({
          id,
          result: {
            protocolVersion: params.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'lokkit-spike', version: '0.0.0' },
          },
        });
      case 'ping':
        return send({ id, result: {} });
      case 'tools/list':
        return send({ id, result: { tools: TOOLS } });
      case 'tools/call': {
        const result = await callTool(params.name, params.arguments);
        if (!result) return send({ id, error: { code: -32602, message: `Unknown tool: ${params.name}` } });
        return send({ id, result });
      }
      default:
        return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    log('internal error:', err);
    send({ id, error: { code: -32603, message: 'Internal error' } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    log('malformed JSON ignored');
    return;
  }
  handle(msg); // not awaited: a blocking task_done must not stall ping or other requests
});
rl.on('close', () => process.exit(0));
