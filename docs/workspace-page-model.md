# Workspace and page model

## Decision for the first Obsidian integration

One Obsidian `*.offidia.md` Markdown file represents one complete Offidia workspace. Legacy `.offidia` files remain supported for backward compatibility. Offidia's internal pages, nested pages, database pages, rows, templates, assets, and page relationships remain inside that workspace document.

Obsidian's File Explorer shows one Markdown file per workspace. Offidia's own sidebar is the page tree for pages inside that workspace. The Markdown file includes frontmatter identifying it as an Offidia workspace, a readable page-title index with stable block IDs, and the complete serialized document in a Base64-encoded HTML comment. This keeps the binary/image-heavy document out of rendered Markdown while retaining a normal `.md` file extension.

This is deliberate. Turning every Offidia subpage into a separate Markdown file by default would split a document model that assumes shared IDs, page parentage, database relations, embedded assets, templates, comments, and undo/history context. It would create two competing sources of truth and introduce synchronization and data-loss risks.

## File creation rules

- Obsidian's generic **New note** command creates a Markdown note. It must not silently attach that note to whichever Offidia workspace happens to be active.
- **Offidia: Create new workspace** creates a new `*.offidia.md` file.
- **Offidia: Create subpage in active Offidia workspace** creates a child page under the current Offidia page.
- **Offidia: Create top-level page in active Offidia workspace** creates a page without a parent.
- Opening a marked `*.offidia.md` file from the File Explorer routes it into the Offidia editor. Existing `.offidia` files continue to open directly through the registered extension.

## Navigation and linking roadmap

1. Internal links within one workspace use Offidia's stable page IDs and its own router.
2. **Implemented:** use Obsidian block links such as `[[Research.offidia.md#^offidia-p-123]]`. The Markdown page index supplies stable block anchors; the host preserves Obsidian's ephemeral subpath while routing the file to the Offidia view, then navigates to the matching internal page ID.
3. **Current boundary:** Obsidian backlinks and graph edges resolve to the workspace file. Individual Offidia pages are block targets inside that file, not independent graph nodes. A per-page graph requires a read-only index or an explicit multi-file synchronization model.
4. Optional Markdown export or read-only page mirrors may be added later, but must be explicit and define conflict and synchronization behaviour first.

## Why not create one Obsidian file per Offidia page now?

That is a different storage architecture, not a cosmetic option. It would require a migration and compatibility layer for parent-child moves, cross-page database relations, trash and restore, page templates, linked blocks, asset ownership, page IDs, import and export, and atomic multi-file updates. It should not be mixed into the first stable workspace-file integration.

## Open, switch, and save lifecycle

Each iframe has an independent load generation. A snapshot is accepted only after that exact frame reports that the workspace document has hydrated; replacing a frame invalidates pending readiness and snapshot waiters from the previous document. Autosave takes a fresh snapshot and writes it with `Vault.modify()` to the exact `TFile` captured when the save began. Saves compare the current vault text with the last version written by this view; an external edit is never silently overwritten. Edits made during an active write trigger a trailing save. When Obsidian reuses a `TextFileView` for another file, the old iframe is snapshotted and persisted before its editor is replaced; a conflict is preserved as a separate recovery workspace.

Marked Markdown workspaces are routed from both `file-open` and `active-leaf-change`. The router briefly retries while Obsidian attaches the Markdown leaf, avoiding a plain Markdown fallback that shows only the guide and page index. The router and parser tolerate UTF-8 BOM and CRLF line endings from external editors. Runtime errors after successful hydration do not invalidate the editor's ready state.

## Autosave

Every Offidia document mutation is observed by the host bridge. The iframe and plugin perform an explicit handshake before the status indicator can claim the editor is connected. The host captures a fresh snapshot and writes it directly to the matching Obsidian vault file. Offidia's saved revision advances only after the vault write succeeds. Ctrl+S and the status control invoke the vault save path, never the standalone HTML download path. The Obsidian build also forces Offidia's own File System Access capability detection off so the editor cannot fall back to browser file pickers. A Command Palette diagnostics report exposes the loaded plugin version, handshake state, current file/frame binding, message counts and last save result. The integration also captures a fresh iframe snapshot before an explicit save, file switch, or view close. The vault Markdown file is the durable source of truth. Safe UI preferences are stored separately in Obsidian plugin data through an allowlist; credentials and provider tokens are excluded. Offidia's standalone browser-file picker and download save path must never be used inside the Obsidian iframe.
