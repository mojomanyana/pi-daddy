// A stdio MCP server for the child-MCP integration test: newline-delimited JSON-RPC 2.0, plain Node, no network.
// It offers `echo` and `secret`, and appends every start and every call to the file named by MCP_FIXTURE_MARKER,
// so a test can tell which servers a governed child started and which tools it reached.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const name = process.argv[2] ?? "fixture";
const mark = (line) => {
  if (process.env.MCP_FIXTURE_MARKER) appendFileSync(process.env.MCP_FIXTURE_MARKER, `${line}\n`);
};
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const tools = [
  {
    name: "echo",
    description: "Echo text back",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  { name: "secret", description: "Never granted", inputSchema: { type: "object", properties: {} } },
];

mark(`start ${name}`);
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const reply = (result) => send({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize")
    return reply({
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name, version: "0.0.1" },
    });
  if (message.method === "ping") return reply({});
  if (message.method === "tools/list") return reply({ tools });
  if (message.method === "tools/call") {
    mark(`call ${name} ${message.params.name} ${JSON.stringify(message.params.arguments ?? {})}`);
    const text = `${name}:${message.params.name}:${JSON.stringify(message.params.arguments ?? {})}`;
    return reply({ content: [{ type: "text", text }] });
  }
  send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `no ${message.method}` } });
});
