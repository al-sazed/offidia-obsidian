# Workspace and page model

## Decision for the first Obsidian integration

One Obsidian `.offidia` file represents one complete Offidia workspace. Offidia's internal pages, nested pages, database pages, rows, templates, assets, and page relationships remain inside that workspace document.

Obsidian's File Explorer shows one file per workspace. Offidia's own sidebar is the page tree for pages inside that workspace.

This is deliberate. Turning every Offidia subpage into a separate Markdown file by default would split a document model that assumes shared IDs, page parentage, database relations, embedded assets, templates, comments, and undo/history context. It would create two competing sources of truth and introduce synchronization and data-loss risks.

## File creation rules

- Obsidian's generic **New note** command creates a Markdown note. It must not silently attach that note to whichever Offidia workspace happens to be active.
- **Offidia: Create new workspace** creates a new `.offidia` file.
- **Offidia: Create subpage in active Offidia workspace** creates a child page under the current Offidia page.
- **Offidia: Create top-level page in active Offidia workspace** creates a page without a parent.
- Opening an existing `.offidia` file from the File Explorer opens that workspace.

## Navigation and linking roadmap

1. Internal links within one workspace use Offidia's stable page IDs and its own router.
2. Cross-workspace links should carry both the workspace file path (or stable vault-relative identifier) and the target page ID. The Obsidian host resolves the file, opens the correct Offidia view, and sends a page-navigation message to its iframe.
3. A future Obsidian-facing link adapter can provide native backlinks and graph integration. It must index references without making a duplicate editable Markdown copy the source of truth.
4. Optional Markdown export or read-only page mirrors may be added later, but must be explicit and define conflict and synchronization behaviour first.

## Why not create one Obsidian file per Offidia page now?

That is a different storage architecture, not a cosmetic option. It would require a migration and compatibility layer for parent-child moves, cross-page database relations, trash and restore, page templates, linked blocks, asset ownership, page IDs, import and export, and atomic multi-file updates. It should not be mixed into the first stable workspace-file integration.

## Autosave

Every Offidia document mutation is observed by the host bridge. The host requests Obsidian's debounced `TextFileView.requestSave()` when the serialized workspace changes. The integration also captures a fresh iframe snapshot before an explicit save or view close. The vault file is the durable source of truth. Offidia's standalone browser-file picker and download save path must never be used inside the Obsidian iframe.
