# Notion capability comparison

Audit date: 2026-12-26

This is a capability audit, not a claim that Offidia is a complete Notion clone. The upstream comparison is pinned to Offidia commit `1d9d78f4c65ddd2382be59bf8a56192da2cbec34`. The goal is to preserve Offidia's existing interaction design and strengthen the Obsidian host integration where it creates real value.

## Capabilities already present in Offidia

| Area | Evidence in the pinned Offidia source | Assessment |
|---|---|---|
| Page/block editor | `block-registry.js`, block renderers, page navigation and editing modules | Core page editing is already the upstream product; do not rebuild its interface in the wrapper. |
| Database layouts | `db-view-table.js`, `db-view-board.js`, `db-view-calendar.js`, `db-view-timeline.js`, `db-view-chart.js`, `db-view-list-gallery.js`, `db-view-feed.js`, `db-view-form.js` | Table, board, calendar, timeline, chart, list/gallery, feed and form code already exists upstream. |
| Relations and rollups | `db-relation-rollup.js` | Database relations, reverse relation updates and rollup calculations already exist. |
| Formulas | `db-formula.js` | Offidia has its own formula parser/evaluator and property-reference model. |
| Backlinks | `backlinks.js` | Internal page backlinks are already computed within an Offidia document. |
| Comments | `comments.js` | Page, block and inline comment threads exist as document data. The source describes these as personal/solo comments, not multi-user collaboration. |
| Templates | `page-templates.js`, `db-row-templates.js` | Page-tree and database-row templates exist. |
| Synced blocks | `block-synced.js` | Synced block groups already have a document-level implementation. |
| Search | `search.js` | Offidia searches pages, block text, comments, database properties and tags. |
| Version history | `version-history.js` | Local page-level snapshots and restore are present. |
| Notion import | `import-notion.js` | A substantial Notion importer exists; importing is not the same as live two-way sync. |

The above is why the Obsidian plugin should not add a second database engine, another block editor, or a redesigned toolbar. Those changes would duplicate upstream functionality and risk making Offidia feel unlike itself.

## Notion benchmark

Notion's current help documentation describes database entries as pages, with multiple views over the same data, including table, list, board, gallery, calendar, timeline and chart, plus forms connected to databases. It also documents relations and rollups between databases, automatic page backlinks, and real-time multi-user editing.

- [Create a database](https://www.notion.com/help/create-a-database)
- [Database views, filters and sorts](https://www.notion.com/help/views-filters-and-sorts)
- [Relations and rollups](https://www.notion.com/help/relations-and-rollups)
- [Links and backlinks](https://www.notion.com/help/create-links-and-backlinks)
- [Collaborate in a Notion workspace](https://www.notion.com/help/collaborate-within-a-workspace)

The database and navigation feature count is not the main gap: Offidia already implements many comparable primitives. The significant differences are the hosting model, workspace-level integration, and multi-user/cloud capabilities.

## Gaps and decisions

| Gap | Current state | Decision |
|---|---|---|
| Link directly to an Offidia internal page from an Obsidian note | Previously only Offidia's internal page IDs were navigable. | **Implemented in this branch:** the Markdown envelope exposes stable block anchors; **Offidia: Copy link to current Offidia page** copies a normal Obsidian link, and opening that link routes into the matching internal page. |
| Obsidian backlinks and graph | Obsidian can link to a page block, but the workspace remains one Markdown file. | Links/backlinks resolve at workspace-file level. Individual Offidia pages are not separate graph nodes. Do not create duplicate editable Markdown files just to inflate the graph. |
| Per-page independent files | All pages, rows, relations, templates and assets live in one Offidia document. | Deferred. A true multi-file model needs atomic hierarchy changes, ID mapping, relation updates, deletion/restore, asset ownership, and conflict resolution. |
| Real-time co-editing, user presence and granular permissions | The plugin is local-first and stores one workspace in one vault file. | Out of scope for this architecture. These require a collaboration service, identity/permission model and conflict-safe concurrent writes; pretending otherwise would be misleading. |
| Notion AI and cross-app AI search | No equivalent cloud AI subsystem is part of Offidia's pinned upstream editor. | Not being added. AI decoration or an unrequested assistant layer would not improve the core editor. |
| Very large workspaces/assets | The plugin stores the serialized document in a Markdown text file. | Dedicated memory, save-latency and large-asset tests are still needed before promising the same scale as standalone Offidia. |

## Engineering priorities

1. Keep the workspace file authoritative and prevent silent data loss.
2. Keep internal page links usable from normal Obsidian notes.
3. Preserve the upstream visual system; make host-level UI changes only where Obsidian integration requires them.
4. Add automated tests for storage, page links, navigation and save acknowledgements.
5. Defer collaboration and per-page file mirroring until there is a concrete synchronization design.

## Important boundary

This project is an Obsidian integration around Offidia, not a rewrite of Offidia and not a promise of one-to-one Notion feature parity. The strongest result is a reliable local-first workspace that feels like Offidia, uses Obsidian's vault and links properly, and preserves the source document without hidden conversion or data loss.
