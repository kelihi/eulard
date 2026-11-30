// Run against a disposable local Eulard instance with two different test users' keys.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const origin = new URL(process.env.EULARD_API_URL).origin;
assert(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname), "Use a local instance");
const owner = process.env.EULARD_API_KEY;
const viewer = process.env.EULARD_TEST_VIEWER_KEY;
assert(owner && viewer && viewer !== owner, "Two synthetic user keys are required");

async function api(key, method, path, body) {
  return fetch(origin + "/api/" + path, {
    method, redirect: "error",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const clients = [];
async function connect(key) {
  const client = new Client({ name: "local-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./eulard-mcp.mjs", import.meta.url))],
    env: { EULARD_API_URL: origin, EULARD_API_KEY: key },
  });
  await client.connect(transport);
  clients.push(client);
  return (name, args = {}) => client.callTool({ name, arguments: args });
}

let path;
try {
  const call = await connect(owner);
  assert.deepEqual((await clients[0].listTools()).tools.map(t => t.name).sort(),
    ["create_diagram", "edit_diagram", "find_diagrams", "get_diagram"]);
  const callViewer = await connect(viewer);
  const invalid = await connect("eul_invalid_local_fixture");
  assert.equal((await invalid("find_diagrams")).structuredContent.error, "unauthorized");

  const title = "MCP test " + randomUUID();
  const source = "flowchart LR\n  A --> B\n  %%@ node B pos=80,20";
  const created = (await call("create_diagram", { title, code: source })).structuredContent;
  const { id, revision } = created;
  assert.ok(id && revision);
  path = "diagrams/" + id;
  assert.equal((await call("get_diagram", { id })).structuredContent.code, source);
  assert.equal((await call("get_diagram", { id, format: "mmd" })).content[0].resource.text, source);
  assert.equal((await callViewer("get_diagram", { id })).structuredContent.error, "not_found");

  const peer = await (await api(viewer, "GET", "me")).json();
  assert.equal((await api(owner, "POST", "shares", { diagramId: id, email: peer.email, permission: "view" })).status, 201);
  assert.equal((await callViewer("find_diagrams", { title, limit: 1 })).structuredContent.items[0].id, id);
  assert.equal((await callViewer("edit_diagram", { id, baseRevision: revision, code: "x" })).structuredContent.status, 403);
  const metadata = await (await api(owner, "PUT", path, { orgShared: "view" })).json();
  assert.equal(metadata.revision, revision);

  const race = await Promise.all(["First", "Second"].map(label =>
    call("edit_diagram", { id, baseRevision: revision, title: label })));
  const winner = race.find(r => !r.isError).structuredContent;
  const conflict = race.find(r => r.isError).structuredContent;
  assert.notEqual(winner.revision, revision);
  assert.deepEqual([conflict.status, conflict.error, conflict.currentRevision], [409, "revision_conflict", winner.revision]);
  const latest = (await call("get_diagram", { id })).structuredContent;
  assert.equal(latest.title, winner.title);
  assert.equal((await api(viewer, "GET", path + "/recovery")).status, 404);
  const history = await (await api(owner, "GET", path + "/recovery")).json();
  assert.equal(history.length, 1);
  const snapshot = await (await api(owner, "GET", path + "/recovery?entry=" + history[0].id)).json();
  assert.equal(snapshot.content.title, title);
  assert.equal(snapshot.content.code, source);
  assert.equal((await api(owner, "PUT", path, { ...snapshot.content, baseRevision: winner.revision })).status, 200);
  const legacy = await api(owner, "PUT", path, { positions: '{"B":{"x":1,"y":2}}' });
  assert.equal(legacy.status, 200);
  assert.notEqual((await legacy.json()).revision, revision);
  assert.ok((await call("edit_diagram", { id, baseRevision: revision, code: "x".repeat(50001) })).isError);
  console.log("Passed discovery, auth, CRUD reads/writes, source export, permissions, concurrent saves, recovery and input bounds.");
} finally {
  if (path) await api(owner, "DELETE", path);
  await Promise.all(clients.map(client => client.close()));
}
