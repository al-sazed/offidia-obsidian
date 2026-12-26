# Offidia for Obsidian

Use Offidia workspaces as native `.offidia` files inside an Obsidian vault.

> **Development status:** early development. This is not yet a stable or community-published plugin. Keep backups of important workspaces and do not use it as the only copy of important data.

## Current design

- Obsidian owns the workspace file and its save lifecycle.
- Each `.offidia` file opens in a dedicated `TextFileView`.
- The Offidia application engine is bundled into the plugin, not copied into every workspace.
- The engine runs in a sandboxed iframe and communicates with Obsidian through a small, versioned message protocol. Offidia's browser-draft persistence is disabled in this host build; Obsidian owns durable saves.
- Switching files recreates the iframe and clears the engine's bootstrap asset map before loading a workspace, preventing sample-document assets from leaking into user files.
- Existing standalone Offidia HTML files and legacy Offidia document JSON can be imported by opening them as `.offidia` files.
- Password-encrypted Offidia files are rejected without modification until encryption is integrated end-to-end.
- Embedded Offidia extensions are preserved as data but are not executed in this build. Browser-only preferences are temporary for the iframe session; IndexedDB-backed features such as browser file-handle memory are unavailable in the opaque sandbox.
- Automatic Offidia self-update checks are disabled. Plugin updates must come through Obsidian/plugin releases. Offidia's Ctrl+S and Save As actions request a host save instead of opening the browser's file picker or downloading a standalone HTML copy. Browser File System Access APIs are disabled inside the sandbox.

## Build

Requirements: Node.js 22 or newer and npm.

```sh
npm install
npm run verify
```

The build uses the pinned Offidia source snapshot in `vendor/offidia`. It applies a small embedded-host patch to a temporary build copy, invokes Offidia's own deterministic HTML assembler, then bundles the result into `main.js`.

## Install for local testing

1. Run `npm run build`.
2. Copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/offidia-workspaces/`.
3. Restart Obsidian or reload plugins.
4. Enable **Offidia** in Community plugins.
5. Use the **+** action in an open Offidia tab, the ribbon button, or Command Palette → **Offidia: Create new workspace**. Each new workspace is a separate `.offidia` file in the vault; open existing workspaces from Obsidian's File Explorer.

## Workspace and page model

One `.offidia` file is one complete workspace. Nested pages, databases, rows, templates, assets, and relationships stay inside that workspace document. The Obsidian File Explorer shows one file per workspace; Offidia's own sidebar shows that workspace's page tree.

Obsidian's generic **New note** command continues to create a Markdown note. It does not silently attach notes to whichever Offidia workspace happens to be active. Use **Offidia: Create new workspace** for another workspace file, **Offidia: Create subpage in active Offidia workspace** for a child page, or **Offidia: Create top-level page in active Offidia workspace** for an unparented page.

We are deliberately not mirroring every subpage to an editable Markdown file by default: that would create two sources of truth for page IDs, hierarchy, database relations, templates, and embedded assets. Native Obsidian backlinks/graph indexing and optional read-only or exported page mirrors are future integration work, not part of this first storage model.

See [the workspace/page model decision](docs/workspace-page-model.md).

## Compatibility and data safety

This first integration targets Obsidian desktop only. It does not expose Offidia's standalone HTML shell as a separate document inside the vault: internal Offidia pages and database rows remain inside one `.offidia` file and do not become separate Markdown files or Obsidian graph nodes.

The `.offidia` container currently stores the Offidia document JSON, plugin-block payloads, and pinned engine version. The parser also accepts a standalone Offidia HTML document and legacy Offidia JSON.

Encrypted workspaces are intentionally unsupported. The plugin refuses to load them rather than risk writing plaintext over an encrypted file. Obsidian's vault is the durable save target; browser-only settings are not currently persisted by the plugin. Some upstream features that depend on IndexedDB, browser file pickers, cloud handles, or background browser storage are unavailable inside the sandbox. Very large workspaces still need dedicated memory/size testing in Obsidian; do not assume Offidia's standalone multi-gigabyte asset limits automatically apply to Obsidian's text-file view.

## Upstream

The bundled editor is based on [Offidia](https://github.com/cr545l/offidia), pinned to commit `1d9d78f4c65ddd2382be59bf8a56192da2cbec34`. Its upstream MIT license is retained at `vendor/offidia/LICENSE`.

This project is an independent integration and is not affiliated with or endorsed by the Offidia author.
