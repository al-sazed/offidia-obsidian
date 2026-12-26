# Changelog

## 0.1.1 — first workspace/page integration test build

- Redirect Offidia Ctrl+S and Save As to the Obsidian host save lifecycle.
- Enable debounced autosave through `TextFileView.requestSave()`.
- Add explicit commands for creating a workspace, a subpage, and a top-level Offidia page.
- Add a tab action for creating another workspace.
- Route Offidia page-block links through the in-app page router.
- Enter Offidia edit mode directly when using Obsidian-hosted page creation.
- Keep one `.offidia` file as one workspace; nested pages remain internal to Offidia.
- Remove the persistent iframe hover label.
- Continue to reject encrypted workspaces without modifying their files.
