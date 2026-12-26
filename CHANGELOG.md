# Changelog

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
