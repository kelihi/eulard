# Changelog

All notable changes to Eulard will be documented in this file.

## v0.1.4 — 2026-11-30

### Bug Fixes

- style edge labels in Mermaid SVG text mode (c8c7161)

## v0.1.3 — 2026-11-30

### Bug Fixes

- keep line and label styles on the same connection when a parallel link is added or deleted (f51331f)
- hide arrowheads with zero-width lines in Preview and its SVG and PNG exports (6c00a62)
- match preview styles to parsed endpoints, custom IDs and parallel link occurrences (23401cd)
- preserve explicit zero line width in styles and serialization (a7b69e0)
- open object style controls without writing inherited paint (e9da633)
- retain ambiguous endpoint annotations without styling a parallel link (b3cde03)

## v0.1.2 — 2026-11-30

### Bug Fixes

- render parallel connections on separate canvas paths and preserve their native line color and width in both views (25a441c)
- honor configured model aliases verified by the Anthropic Models API (bf03f62)
- allow cancelling a new edge style before entering a value (c2349fe)
- skip retired chat models after a catalog lookup (af490a9)
- give pane shortcuts precedence over canvas editing (563b538)

### Other

- Block ambiguous endpoint styling and identify parallel links in the editor (2654a55)
- Keep selected object style editors open until an override is entered (4d55fdb)
- Preserve frontmatter and layered defaults during style edits (8870d5f)
- Keep native linkStyle indices attached to surviving edges (8d3333c)
- Require complete finite pairs in node geometry annotations (155407d)

## v0.1.1 — 2026-11-30

### Features

- fetch Anthropic model list dynamically and remove hardcoded model allowlist (f203989)
- StylePanel selection wiring, defaults canvas parity, native shapes; fix thick-edge width, style precedence, (0,0) positions, malformed-annotation surfacing (4e5a5d9)
- keyboard shortcuts for delete, duplicate, add node (6a4a3df)
- selection-aware canvas toolbar with delete & duplicate (c7abef9)
- deprecate positions and style_overrides sidecar columns (890bfad)
- style panel persists styles into code annotations (fdf79f7)
- AI tools can specify position, size, style, and new shapes (d9afaf8)
- render per-node style from code annotations in React Flow (6cd7b3d)
- color presets in node context menu, persisted to code (5ae077b)
- add hexagon, parallelogram, and trapezoid node shapes (5f76ffb)
- canvas toolbar with shape picker for adding nodes (129f81c)
- drag-to-connect creates edges from canvas (5dff5db)
- double-click empty canvas to create a new node (cfa77b8)
- respect persisted node size when rendering React Flow (d222be9)
- drag-to-resize nodes; size persists via %%@ annotations (0cb1672)
- apply %%@ annotations to mermaid SVG preview (83a39cb)
- drag-to-position now updates code annotations directly (9353501)
- migrate sidecar positions/styles into code on diagram load (a4d43a7)
- one-shot migrator from sidecar JSON to inline annotations (5094e25)
- emit %%@ annotations and verify round-trip (b1a8832)
- merge %%@ annotations into parsed flowchart graph (84d6ba6)
- extend GraphNode with size and per-node style; add new shape types (cfbd92b)
- serialize annotations back to %%@ directives (aceb1bb)
- parse %%@ mermaid annotations into typed Annotation values (5d50cc2)
- add annotation type definitions (efd61b4)
- rename dev environment to staging with custom domain (bb3529d)
- UI and theming overhaul (#39) (2428141)
- persistent version history with JSON Patch diffs (#40) (020f7bc)
- add comprehensive local development environment (#42) (1f00785)
- add native Mermaid subgraph support for visual node grouping (e212152)
- major UI and theming overhaul for professional design (b141019)
- add semver versioning, /release skill, and branch protection (2133878)

### Bug Fixes

- add a node when double-clicking the canvas pane (e65d8a6)
- retain positions assigned by canvas and AI editing tools (a6e2d37)
- keep empty groups and nesting when AI removes nodes (a9b61a7)
- preserve explicit origin positions during style edits (a952a88)
- reset canvas geometry on explicit document reload (ff5938a)
- preserve edits made after confirming discard (58d85b1)
- retire migrated legacy fields on the next explicit save (41529e1)
- clear deleted diagrams from tab recovery (a309988)
- discard a draft only after loading its saved contents (26d124a)
- recover tab drafts only for the authenticated author (9867d4b)
- respect configured pane shortcuts before redo (42ad78c)
- keep editor saves and undo tied to the current diagram (81f9f27)
- drop ghost defaults annotations on reset; show all 9 shapes in context menu (1a3666f)
- identify edge styles by source->target across canvas and preview (f903488)
- resolve merge conflict markers in cloudbuild-prod.yaml (466de91)
- use absolutePosition in reactFlowToGraph for correct coordinate conversion (424ce66)
- subgraph rendering in React Flow canvas and layout parity with Mermaid (accd3a8)
- add VPC connector and auth URLs to deploy-prod.sh (f4d1aa6)
- redirect to login on 401 instead of stuck loading screen (#44) (40a06b9)
- resolve 3 subgraph bugs found by review (#43) (bf86625)
- force mermaid theme via CSS injection, revert dark mode to neutral (1bf3499)
- add @codemirror/view dependency for Docker build (6378c1e)

### Chores

- add repo environment blueprint with pnpm setup (751057d)
- add vitest for parser unit tests (5f0a924)
- remove stale dev.yml workflow (10706f9)
- add CLAUDE.md with project config and git workflow rules (8feccf6)

### Documentation

- teach the AI about %%@ annotations and new shapes (a1e94f1)
- plan visual node editing with code annotations (4bf17fe)

### Styles

- white node fill with darker outlines for light mode mermaid (cc6d156)

### Tests

- reuse the existing Mermaid parser import (f25d28d)
- add tests for Anthropic model list fetching and resolution (0c34478)
- cover annotation parser error and edge cases (588e9e9)

### CI/CD

- pin packageManager to pnpm@9.15.1 so corepack matches Node 20 (avoids pnpm 11 requiring Node 22) (a2f2ad3)

### Other

- Accept source-quoted colors in the style panel (a77f868)
- Quote annotation colors containing spaces across canvas edits (5b986bf)
- Paint default arrowheads and keep export menus above the editor (656636f)
- Keep an emptied group at its last canvas position (30471ab)
- Preserve the selected connection when serializing a chain (a12face)
- List transferred diagrams once with owner permission (59db975)
- Use shared strict Mermaid settings for preview rendering (1219050)
- Keep directed arrowheads in the canvas and exported images (410a1d8)
- Keep legacy edge IDs attached to their original statements (5d531a8)
- Keep empty subgraphs editable after deleting their last member (153f5d9)
- Edit geometry annotations without changing mixed line endings (33db2ce)
- Match organization sharing and sign-in domains case-insensitively (ea3eda1)
- Require an activated recipient for folder ownership transfers (b9f8c48)
- Require a verified recovery administrator before retiring an admin login (7f84d3d)
- Preserve authored flowcharts and nested geometry on the visual canvas (9b5b4bf)
- Exclude generated credentials, browser state and dumps from build contexts (72a8aa9)
- Keep the current editor when a folder rejects creation (e2f6a1c)
- Initialize recovery atomically on existing deployments (2de6677)
- Provide targeted recovery for legacy Google-only accounts (3a10a10)
- Include painted node wrappers and portable font fallbacks in SVG (436d746)
- Keep a measured source preview available for fullscreen code export (f94e369)
- Retain readable positions alongside unrecognized legacy entries (c905022)
- Wait for canvas content edits to render before image capture (b937987)
- Add stdio MCP tools and revision-checked diagram saves (7c4a772)
- Separate share invitations from credentials and enforce folder ownership (30c0d98)
- Export the rendered diagram and preserve explicit styles on edit (27293d9)
- Release: staging environment + recent fixes (#50) (4cbe1f7)
- Add testing skill for Eulard admin panel (#18) (8cd2c34)
- Add hide code editor and keyboard shortcuts for toggling screens/chat (#38) (02055c2)

## [0.1.0] - 2026-03-21

Initial release.

- AI-powered mermaid diagram editor with Claude integration
- Visual canvas (React Flow) with drag-and-drop nodes
- Code editor with live mermaid preview
- Diagram sharing and folder organization
- Google OAuth and email/password authentication
- API key authentication for programmatic access
- Admin dashboard for user and AI settings management
- Export to PNG, SVG, and mermaid code
- Chat sessions with persistent history
- Cloud Run deployment (dev + prod)
- GKE deployment infrastructure (k8s manifests + Terraform)
