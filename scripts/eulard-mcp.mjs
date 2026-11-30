#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

function readConfig() {
  const key = process.env.EULARD_API_KEY;
  if (!key?.startsWith("eul_")) throw new Error("Set EULARD_API_KEY to your Eulard API key.");
  let url;
  try {
    url = new URL(process.env.EULARD_API_URL);
  } catch {
    throw new Error("Set EULARD_API_URL to the Eulard origin.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("EULARD_API_URL must be an HTTPS origin or a loopback HTTP origin.");
  }
  return { origin: url.origin, key };
}

function result(data, isError = false) {
  return { isError, structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function main() {
  const { origin, key } = readConfig();
  const server = new McpServer({ name: "eulard", version: "1.0.0" });
  const id = z.string().regex(/^[\w-]{1,128}$/);
  const title = z.string().min(1).max(200);
  const code = z.string().max(50000);
  const revision = z.string().min(1).max(128);

  // Only these fixed routes on the configured origin can receive the credential.
  async function request(method, path, body, onSuccess) {
    let response;
    let data;
    try {
      response = await fetch(origin + path, {
        method, redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.headers.get("content-type")?.includes("application/json")) {
        data = await response.json();
      }
    } catch {
      return result({ error: "connection_failed", message: "Check the Eulard URL and connection. Read back the result before retrying a write." }, true);
    }
    if (!response.ok) {
      const errors = {
        400: ["invalid_input", "Eulard rejected the input."],
        401: ["unauthorized", "Check or renew the Eulard API key."],
        403: ["forbidden", "This key's user lacks permission."],
        404: ["not_found", "Diagram not found or inaccessible."],
        409: ["revision_conflict", "Read the latest diagram and reconcile changes before editing again."],
        429: ["rate_limited", "Retry after the server's waiting period."],
      };
      const [error, message] = errors[response.status] ?? ["api_error", "Eulard could not complete the request."];
      const detail = { error, message, status: response.status };
      if (response.status === 409 && typeof data?.currentRevision === "string") detail.currentRevision = data.currentRevision;
      return result(detail, true);
    }
    try {
      return onSuccess(data);
    } catch {
      return result({ error: "invalid_response", message: "Check that this Eulard instance supports the MCP REST contract." }, true);
    }
  }
  function receipt(data) {
    // Older deployments do not implement conditional writes or revisions.
    return { id: id.parse(data.id), title: title.parse(data.title), revision: revision.parse(data.revision) };
  }

  server.registerTool("find_diagrams", {
    description: "Find accessible diagrams by title substring, newest first. Omit the title to browse.",
    inputSchema: z.object({
      title: z.string().max(200).default(""), limit: z.number().int().min(1).max(50).default(20),
      offset: z.number().int().min(0).max(1_000_000).default(0),
    }).strict(),
    annotations: { readOnlyHint: true },
  }, async ({ title, limit, offset }) => {
    const query = new URLSearchParams({ title, limit: String(limit + 1), offset: String(offset) });
    return request("GET", `/api/diagrams?${query}`, undefined, rows => result({
      items: rows.slice(0, limit).map(({ id, title, folderId, isShared, permission, updatedAt }) =>
        ({ id, title, folderId, permission: isShared ? permission : "owner", updatedAt })),
      nextOffset: rows.length > limit && offset + limit <= 1_000_000 ? offset + limit : null,
    }));
  });

  server.registerTool("get_diagram", {
    description: "Read saved source, visual metadata, permission and revision. Format mmd exports the saved Mermaid text.",
    inputSchema: z.object({ id, format: z.enum(["document", "mmd"]).default("document") }).strict(),
    annotations: { readOnlyHint: true },
  }, async ({ id, format }) => request("GET", `/api/diagrams/${id}`, undefined, data => {
    const meta = receipt(data);
    if (format === "mmd") return {
      structuredContent: meta,
      content: [{ type: "resource", resource: {
        uri: `eulard://diagrams/${id}/source.mmd`, mimeType: "text/plain", text: data.code,
      } }],
    };
    return result({ ...meta, code: data.code, positions: data.positions, styleOverrides: data.styleOverrides,
      folderId: data.folderId, permission: data.permission });
  }));

  server.registerTool("create_diagram", {
    description: "Create a diagram in your workspace. Optionally supply Mermaid source.",
    inputSchema: z.object({ title, code: code.optional() }).strict(),
  }, async body => request("POST", "/api/diagrams", body, data => result(receipt(data))));

  server.registerTool("edit_diagram", {
    description: "Update title or replace the complete Mermaid source. Preserve existing %%@ annotations. Supply the revision you read.",
    inputSchema: z.object({ id, baseRevision: revision, title: title.optional(), code: code.optional() }).strict(),
  }, async ({ id, baseRevision, ...changes }) => {
    if (!Object.keys(changes).length) return result({ error: "invalid_input", message: "Supply title or code." }, true);
    // Older deployments silently ignore baseRevision. Refuse to send them a write.
    const preflight = await request("GET", `/api/diagrams/${id}`, undefined, data => result(receipt(data)));
    if (preflight.isError) return preflight;
    return request("PUT", `/api/diagrams/${id}`, { baseRevision, ...changes }, data => result(receipt(data)));
  });

  await server.connect(new StdioServerTransport());
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
