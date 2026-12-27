import test from "node:test";
import assert from "node:assert/strict";
import { planTree, readStamp, safeName, stampPage, renameWorkspace, syncPageTree, treeRoot } from "../src/page-tree.ts";

const page = (id, title, parent = null) => ({ id, title, parent, markdown: "" });

test("subpages are planned in folders named after their parent", () => {
  const plan = planTree([page("c", "Child", "p"), page("p", "Parent"), page("q", "parent")], "W", () => false);
  assert.deepEqual(plan.map(p => p.dir + "/" + p.name), ["W/Parent", "W/Parent/Child", "W/parent 2"]);
});

test("titles become safe file names", () => {
  assert.equal(safeName("a/b: c?"), "a b c");
  assert.equal(safeName(".."), "Untitled");
  assert.equal(safeName("Untitled.offidia"), "Untitled");
});

test("a workspace in its own folder uses it; others get a folder beside them", () => {
  assert.equal(treeRoot("Notes/Notes.offidia.md"), "Notes");
  assert.equal(treeRoot("Old.offidia.md"), "Old");
});

test("hand edits to a page file are detected", () => {
  const content = stampPage("w", "W/W.offidia.md", "p", "# Hi");
  assert.equal(readStamp(content).edited, false);
  assert.equal(readStamp(content + "more").edited, true);
});

test("sync links subpages, is stable, and removes only untouched deleted pages", async () => {
  const files = new Map(), folders = new Set();
  const app = { vault: {
    getAbstractFileByPath: path => files.has(path) ? { path } : folders.has(path) ? { path, children: [...files.keys()].filter(key => key.startsWith(path + "/")) } : null,
    getMarkdownFiles: () => [...files.keys()].map(path => ({ path })),
    read: async file => files.get(file.path),
    create: async (path, data) => { assert.ok(!files.has(path)); files.set(path, data); },
    modify: async (file, data) => { files.set(file.path, data); },
    createFolder: async path => { folders.add(path); },
    delete: async folder => { folders.delete(folder.path); },
    trash: async file => { files.delete(file.path); }
  } };
  const pages = [
    { id: "p", title: "Parent", parent: null, markdown: "[Child](offidia-page:c)" },
    { id: "c", title: "My child", parent: "p", markdown: "x" }
  ];
  await syncPageTree(app, "W/W.offidia.md", "w", pages, "home");
  assert.ok(files.get("W/Parent.md").includes("[Child](Parent/My%20child.md)"));
  const before = [...files];
  await syncPageTree(app, "W/W.offidia.md", "w", pages, "home");
  assert.deepEqual([...files], before);
  await syncPageTree(app, "W/W.offidia.md", "w", [pages[0]], "home");
  assert.deepEqual([...files.keys()], ["W/Parent.md"]);
  assert.ok(!folders.has("W/Parent"));
});

test("the home page stays in the workspace file, which is renamed with its folder", async () => {
  const files = new Map([["Untitled/Untitled.md", "workspace"]]), folders = new Set(["Untitled"]);
  const app = { vault: {
    getAbstractFileByPath: path => files.has(path) || folders.has(path) ? { path } : null,
    getMarkdownFiles: () => [...files.keys()].map(path => ({ path })),
    read: async file => files.get(file.path),
    rename: async (entry, path) => {
      const old = entry.path;
      for (const [key, data] of [...files]) if (key === old || key.startsWith(old + "/")) { files.delete(key); files.set(path + key.slice(old.length), data); }
      if (folders.delete(old)) folders.add(path);
      entry.path = path;
    }
  } };
  await syncPageTree(app, "Untitled/Untitled.md", "w", [{ id: "home", title: "Untitled", parent: null, markdown: "x" }], "home");
  assert.equal(files.size, 1);
  await renameWorkspace(app, { path: "Untitled/Untitled.md" }, "w", "Trip");
  assert.deepEqual([...files.keys()], ["Trip/Trip.md"]);
});

test("a two-file workspace from the older layout becomes one file named after its title", async () => {
  const files = new Map([["Untitled/Untitled.offidia.md", "workspace"], ["Untitled/Trip.md", stampPage("w", "Untitled/Untitled.offidia.md", "home", "# Trip")]]);
  const folders = new Set(["Untitled"]);
  const app = { vault: {
    getAbstractFileByPath: path => files.has(path) || folders.has(path) ? { path, children: [1] } : null,
    getMarkdownFiles: () => [...files.keys()].map(path => ({ path })),
    read: async file => files.get(file.path),
    trash: async file => { files.delete(file.path); },
    rename: async (entry, path) => {
      const old = entry.path;
      for (const [key, data] of [...files]) if (key === old || key.startsWith(old + "/")) { files.delete(key); files.set(path + key.slice(old.length), data); }
      if (folders.delete(old)) folders.add(path);
      entry.path = path;
    }
  } };
  const workspace = { path: "Untitled/Untitled.offidia.md" };
  await syncPageTree(app, workspace.path, "w", [{ id: "home", title: "Trip", parent: null, markdown: "# Trip" }], "home");
  await renameWorkspace(app, workspace, "w", "Trip");
  assert.deepEqual([...files.keys()], ["Trip/Trip.md"]);
});