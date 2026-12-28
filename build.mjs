import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.join(root, "vendor", "offidia");
const work = path.join(root, ".build", "offidia");
const htmlPath = path.join(root, ".build", "offidia.html");
function fail(message) { console.error("[build] " + message); process.exit(1); }

if (!fs.existsSync(path.join(vendor, "tools", "build.mjs"))) fail("Pinned Offidia source is missing. Run git submodule update --init --recursive.");
fs.rmSync(path.join(root, ".build"), { recursive: true, force: true });
fs.mkdirSync(path.dirname(work), { recursive: true });
fs.cpSync(vendor, work, { recursive: true, filter: (source) => path.basename(source) !== ".git" });

const bootPath = path.join(work, "src", "js", "boot.js");
let boot = fs.readFileSync(bootPath, "utf8");
if (!(boot.match(/\bupdInit\(\)/g) || []).length) fail("Could not find the expected Offidia updater startup hook.");
boot = boot.replace(/\bupdInit\(\)/g, "/* Obsidian host owns updates. */");
fs.writeFileSync(bootPath, boot);

const pluginsPath = path.join(work, "src", "js", "plugins-core.js");
let plugins = fs.readFileSync(pluginsPath, "utf8");
const safePattern = /const plgSafeUrl = \(\(\) => \{ try \{ return new URLSearchParams\(location\.search\)\.get\('plugins'\) === 'off' \} catch \{ return false \} \}\)\(\)/;
if (!safePattern.test(plugins)) fail("Could not find the expected Offidia embedded-plugin safety switch.");
plugins = plugins.replace(safePattern, "const plgSafeUrl = true");
fs.writeFileSync(pluginsPath, plugins);

const draftPath = path.join(work, "src", "js", "browser-draft.js");
let drafts = fs.readFileSync(draftPath, "utf8");
const draftHook = /function checkDraft\(\) \{\s*const r = draftNext\(draftList\(S\.doc\.docId\), draftAutoOn\(\)\)[\s\S]*?\n\}/;
if (!draftHook.test(drafts)) fail("Could not locate the expected browser-draft startup hook.");
drafts = drafts.replace(draftHook, "function checkDraft() { return false } // Obsidian owns durable persistence.");
const draftWantedPattern = /const draftWanted = \(\) => !F\.handle \|\| !!F\.handle\.save/;
if (!draftWantedPattern.test(drafts)) fail("Could not locate the expected Offidia draft scheduling hook.");
drafts = drafts.replace(draftWantedPattern, "const draftWanted = () => false");
fs.writeFileSync(draftPath, drafts);

const savePath = path.join(work, "src", "js", "app-mode-save.js");
let saveCode = fs.readFileSync(savePath, "utf8");
const saveHook = "async function saveNow() {";
if (!saveCode.includes(saveHook)) fail("Could not locate the expected Offidia save command hook.");
saveCode = saveCode.replace(saveHook, saveHook + "\n  if (window.offidiaObsidianHost) { window.offidiaObsidianHost.save(); return }");
fs.writeFileSync(savePath, saveCode);

const editPath = path.join(work, "src", "js", "app-mode-save.js");
let editCode = fs.readFileSync(editPath, "utf8");
const editHook = "async function enterEdit() {";
if (!editCode.includes(editHook)) fail("Could not locate the expected Offidia edit-mode hook.");
editCode = editCode.replace(editHook, editHook + "\n  if (window.offidiaObsidianHost) { setMode('edit'); return }");
fs.writeFileSync(editPath, editCode);

const connectPath = path.join(work, "src", "js", "sync-connect.js");
let connectCode = fs.readFileSync(connectPath, "utf8");
const saveAsHook = "async function saveAsNewFile() {";
if (!connectCode.includes(saveAsHook)) fail("Could not locate the expected Offidia Save As hook.");
connectCode = connectCode.replace(saveAsHook, saveAsHook + "\n  if (window.offidiaObsidianHost) { window.offidiaObsidianHost.saveAs(); toast(tt('Creating a workspace copy')); return true }");
fs.writeFileSync(connectPath, connectCode);

const linkPath = path.join(work, "src", "js", "import-html-blocks.js");
let linkCode = fs.readFileSync(linkPath, "utf8");
const pageLinkAnchor = "  const a =e.target.closest && e.target.closest('a[href]')\n  if (a && !a.classList.contains('plink') && a.closest('.txt')) {";
if (!linkCode.includes(pageLinkAnchor)) fail("Could not locate Offidia internal page-block click handler.");
linkCode = linkCode.replace(pageLinkAnchor, "  const a =e.target.closest && e.target.closest('a[href]')\n  if (a && a.classList.contains('plink')) { e.preventDefault(); const href = a.getAttribute('href') || ''; const m = /^#p\\/(.+)$/.exec(href); const pageId = m ? decodeURIComponent(m[1]) : ''; if (pageId && (pageById(pageId) || isTrashed(pageId))) go(pageId); else followLink(href); return }\n  if (a && !a.classList.contains('plink') && a.closest('.txt')) {");
fs.writeFileSync(linkPath, linkCode);

const syncPath = path.join(work, "src", "js", "sync-file.js");
let syncCode = fs.readFileSync(syncPath, "utf8");
if (!syncCode.includes("const hasFsa = typeof window.showOpenFilePicker === 'function'")) fail("Could not locate Offidia File System Access detection.");
syncCode = syncCode.replace("const hasFsa = typeof window.showOpenFilePicker === 'function'", "const hasFsa = false // Obsidian owns the file save lifecycle.");
const statusAnchor = "  else if (!F.handle && window.offidiaMobile) {";
if (!syncCode.includes(statusAnchor)) fail("Could not locate Offidia's storage-status branch.");
syncCode = syncCode.replace(statusAnchor, `  else if (window.offidiaObsidianHost) {
    const host = window.offidiaObsidianHost.status();
    if (!host.connected) { cls = "warn"; text = tt("Waiting for Obsidian host…"); }
    else if (host.state === "error") { cls = "bad"; text = tt("Vault save failed · Ctrl+S to retry"); }
    else if (host.state === "saving" || dirty()) { cls = "busy"; text = tt("Saving to Obsidian vault…"); }
    else { cls = "ok"; text = tt("Saved in Obsidian vault"); }
  }
  else if (!F.handle && window.offidiaMobile) {`);
const statusClickAnchor = "function onStatusClick() {";
if (!syncCode.includes(statusClickAnchor)) fail("Could not locate Offidia's status click handler.");
syncCode = syncCode.replace(statusClickAnchor, "function onStatusClick() {\n  if (window.offidiaObsidianHost) { window.offidiaObsidianHost.save(); return }");
const tooltipAnchor = "    : window.offidiaMobile ? tt('문서 설정')";
if (!syncCode.includes(tooltipAnchor)) fail("Could not locate Offidia's status tooltip branch.");
syncCode = syncCode.replace(tooltipAnchor, "    : window.offidiaObsidianHost ? tt('This workspace is stored in the Obsidian vault')\n    : window.offidiaMobile ? tt('문서 설정')");
fs.writeFileSync(syncPath, syncCode);

const mentionPath = path.join(work, "src", "js", "mention-page.js");
let mentionCode = fs.readFileSync(mentionPath, "utf8");
for (const [anchor, replacement] of [
  ["  const found = pageMatches(q, 8).filter((p) => !ctx.embed || !p.db)\n  const out = [", "  const found = pageMatches(q, 8).filter((p) => !ctx.embed || !p.db)\n  let out = ["],
  ["  if (ctx.embed) {\n    out.push(", "  out = ogMergeItems(out, q, ctx)\n  if (ctx.embed) {\n    out.push("],
  ["ctx.miss = items.some((it) => it.page || it.date || it.person)", "ctx.miss = items.some((it) => it.page || it.date || it.person || it.vault)"],
  ["const q = text.slice(ctx.start + ctx.len, off)\n", "const q = text.slice(ctx.start + ctx.len, off)\n  if (q.includes(']')) return closeMenu()\n"]
]) {
  if (!mentionCode.includes(anchor)) fail("Could not locate Offidia's link menu: " + anchor);
  mentionCode = mentionCode.replace(anchor, () => replacement);
}
fs.writeFileSync(mentionPath, mentionCode);

const eventsPath = path.join(work, "src", "js", "events.js");
let eventsCode = fs.readFileSync(eventsPath, "utf8");
const saveShortcut = "if (mod && k === 's' && !e.shiftKey) { e.preventDefault(); saveNow(); return }";
if (!eventsCode.includes(saveShortcut)) fail("Could not locate Offidia's Ctrl+S shortcut.");
eventsCode = eventsCode.replace(saveShortcut, "if (mod && k === 's' && !e.shiftKey) { e.preventDefault(); if (window.offidiaObsidianHost) window.offidiaObsidianHost.save(); else saveNow(); return }");
fs.writeFileSync(eventsPath, eventsCode);

const result = spawnSync(process.execPath, ["tools/build.mjs", "--reset-doc", "--out", htmlPath], { cwd: work, stdio: "inherit" });
if (result.status !== 0) fail("The upstream Offidia build failed.");

let html = fs.readFileSync(htmlPath, "utf8");
const bridge = fs.readFileSync(path.join(root, "src", "wikilinks.js"), "utf8") + "\n;" + fs.readFileSync(path.join(root, "src", "obsidian-host-bridge.js"), "utf8");
const close = "\n})();\n</script>";
if (!html.includes(close)) fail("Could not locate the Offidia runtime closure.");
html = html.replace(close, () => "\n;" + bridge + close);

const storageShim = '<script>\n(() => {\n const data = new Map();\n data.set("offidia:theme", JSON.stringify("__OFFIDIA_THEME__"));\n const initialPreferences = __OFFIDIA_PREFERENCES__;\n if (initialPreferences && typeof initialPreferences === "object") for (const [k,v] of Object.entries(initialPreferences)) if (typeof v === "string") data.set(k,v);\n const storage = { get length() { return data.size; }, key(i) { return [...data.keys()][i] ?? null; }, getItem(k) { k = String(k); return data.has(k) ? data.get(k) : null; }, setItem(k,v) { data.set(String(k),String(v)); }, removeItem(k) { data.delete(String(k)); }, clear() { data.clear(); } };\n try { Object.defineProperty(window,"localStorage",{configurable:false,value:storage}); } catch {}\n try { Object.defineProperty(window,"sessionStorage",{configurable:false,value:storage}); } catch {}\n})();\n</script>\n';
const filePickerShim = '<script>\n(() => {\n for (const key of ["showOpenFilePicker","showSaveFilePicker","showDirectoryPicker"]) { try { Object.defineProperty(window,key,{ configurable:false, value:undefined }); } catch {} }\n})();\n</script>\n';
const marker = "<script>\n'use strict';";
if (!html.includes(marker)) fail("Could not locate the Offidia application script.");
html = html.replace(marker, storageShim + filePickerShim + marker);
const glass = ["glass.css", "editor-extras.css"].map(name => fs.readFileSync(path.join(root, "src", name), "utf8")).join("\n");
if (!html.includes("</head>")) fail("Could not locate the engine's head element.");
html = html.replace("</head>", () => "<style>\n" + glass + "</style>\n</head>");
const motion = fs.readFileSync(path.join(root, "src", "glass.js"), "utf8");
const bodyEnd = html.lastIndexOf("</body>");
if (bodyEnd < 0) fail("Could not locate the engine's body end.");
html = html.slice(0, bodyEnd) + "<script>\n" + motion + "</script>\n" + html.slice(bodyEnd);
fs.writeFileSync(htmlPath, html, "utf8");

await build({ entryPoints:[path.join(root,"src","main.ts")], bundle:true, platform:"browser", format:"cjs", target:"es2020", outfile:path.join(root,"main.js"), external:["obsidian"], loader:{".html":"text"}, sourcemap:false, legalComments:"none" });
const bundlePath = path.join(root, "main.js");
const bundle = fs.readFileSync(bundlePath, "utf8");
for (const marker of [
  "persistCurrentFrameBeforeSwitch",
  "captureSnapshotPayload"
]) {
  if (!bundle.includes(marker)) fail("Generated plugin bundle is missing a vault-writer marker: " + marker);
}
if (!bundle.includes("this.app.vault.modify(") || !bundle.includes("targetFile")) {
  fail("Generated plugin bundle is missing the direct Obsidian vault write.");
}
const engine = fs.readFileSync(htmlPath, "utf8");
for (const marker of [
  "window.offidiaObsidianHost.save(); else saveNow();",
  "Saved in Obsidian vault",
  'case "save-complete"',
  'hostSaveState="saving"',
  "This workspace is stored in the Obsidian vault",
  "Waiting for Obsidian host",
  'case "host-connected"',
  "const hasFsa = false"
]) {
  if (!engine.includes(marker)) fail("Generated Offidia engine is missing a host-save integration marker: " + marker);
}
if (!bundle.includes("Show save bridge diagnostics") || !bundle.includes("Offidia save bridge diagnostics")) fail("Plugin bundle is missing the save bridge diagnostics command.");
console.log("[build] Offidia engine embedded; Obsidian vault persistence, explicit handshake, diagnostics and browser file-picker shutdown verified.");
