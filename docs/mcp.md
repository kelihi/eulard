# Connect an MCP client

From a checkout of this release, run `pnpm install --frozen-lockfile` with Node 20 or later. Configure your MCP client to start `node` with the absolute path to `scripts/eulard-mcp.mjs` as its only argument. Give the process these environment variables through the client's secret or environment settings.

| Variable | Value |
|---|---|
| `EULARD_API_URL` | The Eulard origin, e.g. `https://eulard.kelihi.com` or `http://127.0.0.1:3000` for local development |
| `EULARD_API_KEY` | Your personal Eulard API key. Admins can issue their own key in Admin → API Keys. A signed-in user can also create a personal key with POST /api/api-keys. The key has that account's permissions |

A client that inherits both variables from its host environment can use the following configuration. Replace the example path with your checkout path. Clients that isolate subprocess environments need both variables set explicitly in the client.

```json
{
  "mcpServers": {
    "eulard": {
      "command": "node",
      "args": ["/absolute/path/to/eulard/scripts/eulard-mcp.mjs"]
    }
  }
}
```

| Tool | Use |
|---|---|
| `find_diagrams` | Browse or match part of a title across accessible diagrams. Use the returned `nextOffset` with the same filter for the next page. |
| `get_diagram` | Read the source, legacy visual metadata, permission and opaque revision. Set `format: "mmd"` for an embedded plain-text resource containing the saved source, including any `%%@` annotations. |
| `create_diagram` | Provide a title and optional Mermaid source. Returns the new ID and revision. |
| `edit_diagram` | Provide an ID, `baseRevision` and a new title, source or both. A code edit replaces the entire source. Preserve any annotations for positions and styles you want to keep. |

For a `revision_conflict`, read the latest document and reconcile the intended edit before submitting a new base revision. A connection failure can occur after a write has committed. Check the diagram or browse recent creations before retrying. Source export is text-only. A successful save confirms storage, not Mermaid syntax or image rendering.

## Styling parallel flowchart connections

An edge annotation targets the only connection with its directed endpoints. When a pair has multiple connections, add its zero-based occurrence in Mermaid source order. For example, this styles the label and line of the second connection.

```mermaid
flowchart LR
    A -->|request| B
    A -->|retry| B
    %%@ edge A->B#1 color=purple width=3 font="Courier New" fontSize=14 fontColor=navy
```

Canvas and chat topology edits update the occurrence as links are added, reordered or removed. When replacing the source directly, update the occurrence if the order within that pair changes. An unqualified annotation on a parallel pair stays inactive.

## REST and recovery

Diagram create, read and update return `revision`. `PUT /api/diagrams/{id}` accepts an optional `baseRevision`. A stale conditional write returns HTTP 409 with `currentRevision`. Existing clients omitting the precondition keep their previous write behavior. Matching content produces the same revision. Changes to title, source or either legacy visual metadata field affect it. Moving the diagram or changing organization sharing preserves it.

Each content change saves its previous title, code and legacy visual fields in the same database transaction. The current owner can list the latest 20 eligible snapshots with `GET /api/diagrams/{id}/recovery` and read one with `?entry={entryId}`. Only snapshots taken under that owner are readable. To restore, PUT the snapshot's `content` fields with the **current** base revision. Deleting a diagram deletes its recovery history.

**Local integration test.** With the server running, set both connection variables above plus `EULARD_TEST_VIEWER_KEY` for a second synthetic user. Run `node scripts/test-mcp.mjs`. The test creates, shares, edits and deletes a local fixture.

**Rollout.** On an existing installation, the first diagram update or owner recovery read creates the recovery table automatically using the application's database role. Concurrent app instances coordinate in PostgreSQL. Fresh installations also create it during initialization. The app role needs permission to create the table and its sequence in the app schema. Existing diagrams need no backfill.
