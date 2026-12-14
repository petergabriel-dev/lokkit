#!/usr/bin/env node
// Lokkit M7 probe: a stdio MCP server in the relay's shape. Dev-only, never shipped.
// At start it connects to the Unix socket named by LOKKIT_PROBE_SOCK and writes one line,
// "hello <LOKKIT_PROBE_LABEL>", so the probe can tell that a server started by the agent reached a
// socket inside the protected folder (probes P2c and P3c). Then it serves one tool, `probe_ping`.
// Newline-delimited JSON-RPC 2.0 over stdio; stdout carries protocol messages only. No listener.
import { connect } from 'node:net';
import { createInterface } from 'node:readline';

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

const sock = process.env.LOKKIT_PROBE_SOCK;
if (sock) {
  const socket = connect(sock, () => socket.end(`hello ${process.env.LOKKIT_PROBE_LABEL ?? ''}\n`));
  socket.on('error', (error) => console.error(`[lokkit-probe] socket: ${error.code ?? error.message}`));
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg === null || typeof msg !== 'object' || !('id' in msg)) return;
  const { id, method, params = {} } = msg;
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lokkit', version: '0.0.0' } } });
  } else if (method === 'tools/list') {
    send({ id, result: { tools: [{ name: 'probe_ping', description: 'Lokkit probe: replies pong.', inputSchema: { type: 'object', properties: {} } }] } });
  } else if (method === 'tools/call' && params.name === 'probe_ping') {
    send({ id, result: { content: [{ type: 'text', text: 'pong' }] } });
  } else {
    send({ id, error: { code: -32601, message: `unknown method ${method}` } });
  }
});
