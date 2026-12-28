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
  await syncPageTree(app, "W/W.offidia.md", "w", pages);
  assert.ok(files.get("W/Parent.md").includes("[Child](Parent/My%20child.md)"));
  const before = [...files];
  await syncPageTree(app, "W/W.offidia.md", "w", pages);
  assert.deepEqual([...files], before);
  await syncPageTree(app, "W/W.offidia.md", "w", [pages[0]]);
  assert.deepEqual([...files.keys()], ["W/Parent.md"]);
  assert.ok(!folders.has("W/Parent"));
});

function vaultOf(initial) {
  const files = new Map(Object.entries(initial)), folders = new Set(), entries = new Map();
  for (const path of files.keys()) folders.add(path.slice(0, path.lastIndexOf("/")));
  const entry = path => entries.get(path) ?? entries.set(path, { path }).get(path);
  return { files, entry, app: { vault: {
    getAbstractFileByPath: path => files.has(path) || folders.has(path) ? entry(path) : null,
    getMarkdownFiles: () => [...files.keys()].map(entry),
    read: async file => files.get(file.path),
    create: async (path, data) => { assert.ok(!files.has(path)); files.set(path, data); },
    modify: async (file, data) => { files.set(file.path, data); },
    createFolder: async path => { folders.add(path); },
    trash: async file => { files.delete(file.path); entries.delete(file.path); },
    rename: async (target, path) => {
      const old = target.path;
      for (const [key, data] of [...files]) if (key === old || key.startsWith(old + "/")) {
        const moved = entry(key), next = path + key.slice(old.length);
        files.delete(key); files.set(next, data); entries.delete(key); moved.path = next; entries.set(next, moved);
      }
      if (folders.delete(old)) folders.add(path);
      target.path = path;
    }
  } } };
}

test("the first page has its own file and the folder takes the workspace name", async () => {
  const { app, files, entry } = vaultOf({ "Test 0/Test 0.md": "workspace" });
  const pages = [{ id: "home", title: "Test 0", parent: null, markdown: "a" }, { id: "b", title: "Test 1", parent: null, markdown: "b" }];
  await syncPageTree(app, "Test 0/Test 0.md", "w", pages);
  assert.equal(await renameWorkspace(app, entry("Test 0/Test 0.md"), "w", "Demo"), true);
  await syncPageTree(app, "Demo/Demo.md", "w", pages);
  assert.deepEqual([...files.keys()].sort(), ["Demo/Demo.md", "Demo/Test 0.md", "Demo/Test 1.md"]);
});

test("a page with the workspace's name does not take its place", async () => {
  const { app, files, entry } = vaultOf({ "Old/Old.md": "workspace" });
  const pages = [{ id: "home", title: "Demo", parent: null, markdown: "a" }];
  await syncPageTree(app, "Old/Old.md", "w", pages);
  await renameWorkspace(app, entry("Old/Old.md"), "w", "Demo");
  await syncPageTree(app, "Demo/Demo.md", "w", pages);
  assert.deepEqual([...files.keys()].sort(), ["Demo/Demo 2.md", "Demo/Demo.md"]);
});