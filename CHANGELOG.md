# Changelog

## 0.1.5

- Gate snapshots on the current iframe generation finishing document hydration; stale or booting frames cannot acknowledge saves.
- Coalesce overlapping saves and report snapshot failures without covering the editor UI.
- Retry marked Markdown workspace routing after leaf activation so `.offidia.md` files do not remain in the plain Markdown guide view.
- Accept UTF-8 BOM and CRLF output from external Markdown editors; prevent post-load runtime errors from invalidating an already-ready editor.
- Add iframe lifecycle and external-editor regression tests.

## 0.1.4

- Persist safe UI preferences (theme, language, sidebar layout, fonts and navigation state) in Obsidian plugin data.
- Seed allowlisted preferences before Offidia boots so the settings take effect on startup.
- Exclude AI provider keys, Notion tokens, cloud credentials, MCP tokens and plugin secrets from the preference persistence bridge.
- Generate Obsidian-compatible block IDs for imported page IDs that contain unsupported characters.
- Use callback-based srcdoc placeholder replacement to avoid replacement-string interpolation.

## 0.1.3

- Add Obsidian block links for individual Offidia pages. Use the Copy link to current Offidia page command to copy a link that opens the workspace at that page.
- Preserve Obsidian's ephemeral subpath while routing a Markdown workspace into the Offidia editor.
- Correlate every explicit snapshot request with its own response so unrelated autosave snapshots cannot acknowledge a save.
- Refuse to write a stale snapshot when the iframe does not acknowledge the requested state.
- Route Offidia Save As to a new vault workspace copy with an independent document ID.
- Add a non-destructive converter for legacy .offidia workspaces.
- Add a Notion capability audit to separate existing Offidia functionality from genuine integration gaps.

## 0.1.2

- Introduce Markdown-backed .offidia.md workspaces while retaining legacy .offidia support.
- Route Ctrl+S and Save As through the Obsidian host.
- Add Markdown workspace round-trip tests and CI install-bundle validation.
