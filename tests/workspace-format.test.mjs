import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOffidiaPreferences, isPersistableOffidiaPreferenceKey } from "../src/preferences.ts";
import { EditorReadiness } from "../src/editor-readiness.ts";
import { obsidianBlockIdForPage, parseWorkspace, serializeWorkspace, serializeMarkdownWorkspace, createBlankDocument } from "../src/workspace-format.ts";

test("empty file creates a minimal blank Offidia document", () => {
  const parsed = parseWorkspace("", "Ideas", "Ideas.offidia");
  assert.equal(parsed.document.format, "offidia/notes");
  assert.equal(parsed.document.title, "Ideas");
  assert.equal(parsed.document.pages.length, 1);
  assert.equal(parsed.document.pages[0].blocks.length, 1);
});
test("legacy Offidia JSON preserves unknown fields", () => {
  const legacy = {format:"offidia/notes",version:1,docId:"legacy",title:"Legacy",home:"p1",pages:[{id:"p1",title:"Home",parent:null,blocks:[],customField:"keep"}],assets:{image:"data:image/png;base64,AAAA"},customTopLevel:{keep:true}};
  const parsed = parseWorkspace(JSON.stringify(legacy), "Legacy", "legacy");
  assert.equal(parsed.document.customTopLevel.keep, true);
  assert.equal(parsed.document.pages[0].customField, "keep");
  assert.equal(parsed.document.assets.image, "data:image/png;base64,AAAA");
});
test("container round-trips document and plugin payloads", () => {
  const document = createBlankDocument("Round trip", "round-trip");
  const plugins = [{text:'{"manifest":{"id":"sample"},"main":"void 0"}',off:true}];
  const parsed = parseWorkspace(serializeWorkspace(document,plugins,"1.4.0"),"Round trip","round-trip");
  assert.deepEqual(parsed.document,document);
  assert.deepEqual(parsed.plugins,plugins);
  assert.equal(parsed.engineVersion,"1.4.0");
});
test("standalone Offidia HTML imports document, assets and plugin blocks", () => {
  const doc = {format:"offidia/notes",version:1,docId:"html-import",title:"HTML import",home:"p1",pages:[{id:"p1",title:"Home",parent:null,blocks:[]}]};
  const html = ['<!doctype html>','<script type="application/offidia+json" id="offidia-doc">',JSON.stringify(doc),'</script>','<script type="application/offidia+asset" data-key="image-1">data:image/png;base64,AAAA</script>','<script type="application/offidia+plugin" data-id="demo" data-off>{"manifest":{"id":"demo"},"main":"void 0"}</script>'].join("");
  const parsed = parseWorkspace(html,"Imported","imported");
  assert.equal(parsed.document.assets["image-1"],"data:image/png;base64,AAAA");
  assert.equal(parsed.plugins.length,1);
  assert.equal(parsed.plugins[0].off,true);
});
test("encrypted workspaces are rejected instead of rewritten as plaintext", () => {
  const encrypted = JSON.stringify({format:"offidia/encrypted",version:1,docId:"locked",cipher:"AES-256-GCM"});
  assert.throws(()=>parseWorkspace(encrypted,"Locked","locked"),/password-encrypted/);
});
test("malformed workspace JSON is rejected", () => {
  assert.throws(()=>parseWorkspace("{bad","Broken","broken"),/not valid JSON/);
});

test("embedded build patch routes Offidia page-block links through the internal router", () => {
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(build.includes("a.classList.contains('plink')"));
  assert.ok(build.includes("go(pageId)"));
  assert.ok(build.includes("followLink(href)"));
});

test("Obsidian exposes separate workspace, subpage and root-page commands", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('id:"create-workspace"'));
  assert.ok(main.includes('id:"create-subpage"'));
  assert.ok(main.includes('id:"create-root-page"'));
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(bridge.includes("await enterEdit()"));
  assert.ok(bridge.includes("addPage(parentId)"));
});

test("standalone save and Save As paths are intercepted by the Obsidian host", () => {
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(build.includes("async function saveNow()"));
  assert.ok(build.includes("async function saveAsNewFile()"));
  assert.ok(build.includes("window.offidiaObsidianHost.save();"));
  assert.ok(build.includes("window.offidiaObsidianHost.saveAs();"));
});


test("Markdown workspace is a normal Markdown file with a round-trippable hidden payload", () => {
  const document = createBlankDocument("বাংলা Ideas", "বাংলা-Ideas");
  document.pages.push({
    id: "child-page",
    title: "Nested research",
    parent: "p-home",
    created: new Date().toISOString(),
    blocks: [{ id: "child-block", type: "p", html: "Hello from nested page" }]
  });
  document.assets = { image: "data:image/png;base64,AAECAw==" };
  const plugins = [{ text: '{"manifest":{"id":"preserved"}}', off: false }];
  const markdown = serializeMarkdownWorkspace(document, plugins, "1.4.1");

  assert.match(markdown, /^---\r?\noffidia-workspace: true/m);
  assert.match(markdown, /tags:\n  - offidia/);
  assert.match(markdown, /## Pages/);
  assert.match(markdown, /Nested research/);
  assert.match(markdown, /<!-- OFFIDIA-WORKSPACE-DATA:V1/);

  const parsed = parseWorkspace(markdown, "বাংলা Ideas", "বাংলা-Ideas.offidia.md");
  assert.deepEqual(parsed.document, document);
  assert.deepEqual(parsed.plugins, plugins);
  assert.equal(parsed.engineVersion, "1.4.1");
});

test("Markdown workspace parser accepts UTF-8 BOM and CRLF from external editors", () => {
  const document = createBlankDocument("External edit", "external-edit");
  const markdown = serializeMarkdownWorkspace(document, [], "1.4.1");
  const externalEditorOutput = "\uFEFF" + markdown.replace(/\n/g, "\r\n");
  const parsed = parseWorkspace(externalEditorOutput, "External edit", "External edit.offidia.md");
  assert.deepEqual(parsed.document, document);
});

test("Markdown workspace parser refuses missing or corrupted hidden payload", () => {
  const missing = "---\noffidia-workspace: true\n---\n\nNo payload.";
  assert.throws(() => parseWorkspace(missing, "Broken", "Broken.offidia.md"), /not valid JSON|payload is missing|supported Offidia/);
  const corrupt = [
    "---",
    "offidia-workspace: true",
    "---",
    "<!-- OFFIDIA-WORKSPACE-DATA:V1",
    "%%%not-base64%%%",
    "-->"
  ].join("\n");
  assert.throws(() => parseWorkspace(corrupt, "Broken", "Broken.offidia.md"), /not valid Base64 UTF-8/);
});

test("new workspaces use Markdown files while legacy .offidia files stay supported", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('path = title + "/" + title + ".md"'));
  assert.ok(main.includes('serializeMarkdownWorkspace(document, [], "1.4.1")'));
  assert.ok(main.includes('this.registerExtensions(["offidia"], VIEW_TYPE_OFFIDIA)'));
  assert.ok(main.includes('this.app.workspace.on("file-open"'));
});

test("iframe Ctrl+S is captured and delegated to Obsidian host", () => {
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(bridge.includes('window.addEventListener("keydown"'));
  assert.ok(bridge.includes('event.stopImmediatePropagation()'));
  assert.ok(bridge.includes('post("save-now")'));
  assert.ok(bridge.includes('post("save-as")'));
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('case "save-now": void this.save(); break;'));
  assert.ok(main.includes("await this.app.vault.modify(targetFile,next)"));
  assert.ok(main.includes("this.app.vault.read(targetFile)"));
});


test("legacy conversion is available and preserves the original file", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('id:"convert-legacy-workspace"'));
  assert.ok(main.includes('sourceFile.path.replace(/\\.offidia$/i, ".offidia.md")'));
  assert.ok(main.includes('const target = await this.app.vault.create(targetPath, content)'));
  assert.ok(main.includes('original .offidia file was kept as a backup'));
});

test("Offidia Save As creates a separate vault workspace without deleting the source", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('case "save-as": this.duplicateWorkspaceAction(this); break;'));
  assert.ok(main.includes("const target = await this.app.vault.create(targetPath, copiedData)"));
  assert.ok(main.includes("await view.leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: target.path } })"));
  assert.ok(main.includes("const copiedData = markdown"));
  assert.ok(main.includes("Workspace copy created:"));
  assert.ok(main.includes('parsed.document.docId = "obsidian-" + crypto.randomUUID().replace(/-/g, "")'));
});


test("Markdown page index exposes stable Obsidian block anchors", () => {
  const document = createBlankDocument("Linkable", "linkable");
  document.pages.push({
    id: "p-child-123",
    title: "Child page",
    parent: "p-home",
    created: new Date().toISOString(),
    blocks: []
  });
  const markdown = serializeMarkdownWorkspace(document, [], "1.4.1");
  assert.equal(obsidianBlockIdForPage("p-child-123"), "offidia-p-child-123");
  assert.ok(markdown.includes("^offidia-p-home"));
  assert.ok(markdown.includes("^offidia-p-child-123"));
});

test("Obsidian page links preserve subpaths and navigate inside the Offidia workspace", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(main.includes('this.app.fileManager.generateMarkdownLink(this.file, "", subpath)'));
  assert.ok(main.includes("const ephemeralState = leaf.view.getEphemeralState()"));
  assert.ok(main.includes("}, ephemeralState)"));
  assert.ok(main.includes('this.postToFrame("open-page",{pageId:page.id})'));
  assert.ok(main.includes('case "page-opened": this.currentPageId=stringValue(message.payload?.pageId,this.currentPageId); this.highlightPage(); break;'));
  assert.ok(bridge.includes('case "open-page"'));
  assert.ok(bridge.includes("go(pageId)"));
  assert.ok(bridge.includes("pageId:S.pageId"));
});

test("snapshot capture waits for the current iframe to finish loading before requesting state", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes("this.editorReadiness.begin()"));
  assert.ok(main.includes("await this.editorReadiness.wait(generation,8000)"));
  assert.ok(main.includes("generation!==this.frameGeneration"));
  assert.ok(main.includes("this.resolveSnapshotWaiter(requestId,null)"));
  assert.ok(main.includes("this.saveFreshSnapshot(undefined,false)"));
  assert.ok(main.includes("The current editor did not return a fresh snapshot."));
  assert.ok(main.includes("await this.app.vault.modify(targetFile,next)"));
});


test("new iframe generations invalidate readiness waits from older documents", async () => {
  const readiness = new EditorReadiness();
  const first = readiness.begin();
  const pendingFirst = readiness.wait(first, 1000);
  const second = readiness.begin();
  assert.equal(await pendingFirst, false);
  assert.equal(readiness.markReady(first), false);
  const pendingSecond = readiness.wait(second, 1000);
  assert.equal(readiness.markReady(second), true);
  assert.equal(await pendingSecond, true);
});

test("snapshot readiness does not resolve until the workspace has hydrated", async () => {
  const readiness = new EditorReadiness();
  const generation = readiness.begin();
  let settled = false;
  const pending = readiness.wait(generation, 1000).then(value => { settled = true; return value; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(readiness.markReady(generation), true);
  assert.equal(await pending, true);
  assert.equal(settled, true);
});

test("failed or timed-out editor loads cannot be treated as ready", async () => {
  const readiness = new EditorReadiness();
  const failedGeneration = readiness.begin();
  assert.equal(readiness.markFailed(failedGeneration), true);
  assert.equal(await readiness.wait(failedGeneration, 10), false);
  const timedOutGeneration = readiness.begin();
  assert.equal(await readiness.wait(timedOutGeneration, 1), false);
  assert.equal(readiness.markReady(timedOutGeneration), true);
});

test("Markdown workspace routing retries after the active leaf changes", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes(`this.registerEvent(this.app.workspace.on("active-leaf-change"`));
  assert.ok(main.includes("for (let attempt = 0; attempt < 8; attempt++)"));
  assert.ok(main.includes("window.setTimeout(resolve, 50)"));
});

test("runtime errors after hydration do not poison save readiness", async () => {
  const readiness = new EditorReadiness();
  const generation = readiness.begin();
  assert.equal(readiness.markReady(generation), true);
  assert.equal(readiness.markFailed(generation), false);
  assert.equal(await readiness.wait(generation, 1), true);
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes("const wasLoading = this.loading"));
  assert.ok(main.includes("if (wasLoading) this.editorReadiness.markFailed(this.frameGeneration)"));
});

test("save acknowledgements are correlated to the exact snapshot request", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(main.includes('const requestId="snapshot-"+(++this.snapshotSequence)'));
  assert.ok(main.includes("frame.contentWindow?.postMessage"));
  assert.ok(main.includes('type:"snapshot",payload:{requestId}'));
  assert.ok(main.includes("this.snapshotWaiters.set(requestId,finish)"));
  assert.ok(main.includes("this.snapshotWaiters.get(requestId)?.(payload)"));
  assert.ok(bridge.includes("sendSnapshot=(requestId)"));
  assert.ok(bridge.includes("{requestId}:{})"));
});


test("Obsidian block IDs stay valid and collision-resistant for imported page IDs", () => {
  const underscoreId = obsidianBlockIdForPage("p_child");
  const hyphenId = obsidianBlockIdForPage("p-child");
  const unicodeId = obsidianBlockIdForPage("পৃষ্ঠা-১");
  const longId = obsidianBlockIdForPage("p".repeat(90));
  for (const id of [underscoreId, hyphenId, unicodeId, longId]) {
    assert.match(id, /^offidia-[A-Za-z0-9-]+$/);
  }
  assert.notEqual(underscoreId, hyphenId);
});


test("loading a persisted workspace resets Offidia's synthetic load revision to a clean baseline", () => {
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(bridge.includes("const storedModified=payload.document.modified"));
  assert.ok(bridge.includes("const storedPages=new Map(payload.document.pages"));
  assert.ok(bridge.includes("S.doc.modified=storedModified"));
  assert.ok(bridge.includes("S.savedRev=S.rev"));
  assert.ok(bridge.includes('hostSaveState="saved"'));
  assert.ok(bridge.includes("renderStatus()"));
});

test("autosave writes directly to the captured Obsidian TFile and acknowledges only after the vault write", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  assert.ok(main.includes("const targetFile=this.file"));
  assert.ok(main.includes("await this.app.vault.modify(targetFile,next)"));
  assert.ok(main.includes('this.postToFrame("save-complete",{revision:this.lastSnapshotRevision})'));
  assert.ok(main.includes('this.postToFrame("save-failed",{message})'));
  assert.ok(bridge.includes('case "save-complete"'));
  assert.ok(bridge.includes("S.savedRev=Math.max(S.savedRev"));
});

test("switching files persists the old iframe snapshot before replacing its editor", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes("this.pendingViewData={data,clear,filePath}"));
  assert.ok(main.includes("this.persistCurrentFrameBeforeSwitch(oldPath,oldFrame,oldGeneration)"));
  assert.ok(main.includes("await this.app.vault.modify(oldFile,content)"));
  assert.ok(main.includes("this.installViewData(pending.data,pending.clear,pending.filePath)"));
});

test("external changes are not overwritten by autosave; a recovery workspace is created", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes("if(current!==baseline && current!==next)"));
  assert.ok(main.includes("createRecoveryCopy(targetFile,next)"));
  assert.ok(main.includes("The vault file changed outside Offidia"));
});

test("Offidia status bar reports Obsidian vault save state and Ctrl+S bypasses browser download", () => {
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(bridge.includes('status: () => ({state:hostSaveState,error:hostSaveError,connected:hostConnected,pluginVersion})'));
  assert.ok(build.includes('else if (host.state === "error")'));
  assert.ok(bridge.includes('hostSaveState=dirty()?"saving":"saved"'));
  assert.ok(build.includes("Saved in Obsidian vault"));
  assert.ok(build.includes("window.offidiaObsidianHost.save(); else saveNow();"));
  assert.ok(build.includes("window.offidiaObsidianHost.save(); return"));
});

test("the iframe must handshake with the Obsidian plugin before the editor claims to be connected", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(main.includes('this.postToFrame("host-connected",{pluginVersion:PLUGIN_VERSION'));
  assert.ok(main.includes("getSaveDiagnostics():string"));
  assert.ok(main.includes('id:"save-bridge-diagnostics"'));
  assert.ok(bridge.includes('case "host-connected"'));
  assert.ok(bridge.includes("connected:hostConnected"));
  assert.ok(bridge.includes('hostSaveState="connecting"'));
  assert.ok(build.includes("Waiting for Obsidian host"));
});

test("the Obsidian build disables Offidia File System Access detection at source level", () => {
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(build.includes("const hasFsa = false // Obsidian owns the file save lifecycle."));
  assert.ok(build.includes("Could not locate Offidia File System Access detection."));
});

test("save precondition failures are visible and available in host diagnostics", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(main.includes('if(!targetFile)return this.failSave("No active Obsidian workspace file is attached to this view."'));
  assert.ok(main.includes('if(targetPath!==this.frameFilePath)return this.failSave("The active vault file and iframe file do not match.'));
  assert.ok(main.includes("private failSave(message:string,reportFailure:boolean):false"));
  assert.ok(main.includes('this.lastSaveResult="failed"'));
});

test("only non-secret Offidia interface preferences are persisted", () => {
  const preferences = normalizeOffidiaPreferences({
    "offidia:theme": '"dark"',
    "offidia:lang": '"en"',
    "offidia:expanded:doc-123": '["p-home","p-child"]',
    "offidia:recent:doc-123": '["p-home"]',
    "offidia:ai-providers": '{"openai":{"key":"sk-secret"}}',
    "offidia:notion": '{"token":"secret"}',
    "offidia:cloud-auth:gdrive": '{"refresh":"secret"}',
    "offidia:plugin-secrets:example": '{"token":"secret"}',
    "offidia:ai-mcp": '{"servers":[{"token":"secret"}]}',
    "unrelated": "do not persist"
  });

  assert.deepEqual(preferences, {
    "offidia:theme": '"dark"',
    "offidia:lang": '"en"',
    "offidia:expanded:doc-123": '["p-home","p-child"]',
    "offidia:recent:doc-123": '["p-home"]'
  });
  assert.equal(isPersistableOffidiaPreferenceKey("offidia:ai-providers"), false);
  assert.equal(isPersistableOffidiaPreferenceKey("offidia:notion"), false);
  assert.equal(isPersistableOffidiaPreferenceKey("offidia:cloud-auth:gdrive"), false);
  assert.equal(isPersistableOffidiaPreferenceKey("offidia:expanded:doc-123"), true);
});

test("preference persistence is size-bounded and rejects non-string data", () => {
  const preferences = normalizeOffidiaPreferences({
    "offidia:theme": '"dark"',
    "offidia:lang": { secret: "not a string" },
    "offidia:fonts": "x".repeat(40_000)
  });
  assert.deepEqual(preferences, { "offidia:theme": '"dark"' });
});


test("safe UI preferences persist through Obsidian without copying credentials", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../src/obsidian-host-bridge.js", import.meta.url), "utf8");
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(main.includes("await this.loadData()"));
  assert.ok(main.includes("this.saveData({ version: 1, preferences: this.offidiaPreferences, glass: this.glass, zoom: this.zoom })"));
  assert.ok(bridge.includes('post("preferences-changed",{preferences:safePreferences()})'));
  assert.ok(bridge.includes("restorePreferences(payload.preferences)"));
  assert.ok(bridge.includes("preferences:safePreferences()"));
  assert.ok(main.includes('replace("__OFFIDIA_PREFERENCES__",() => encodedPreferences)'));
  assert.ok(build.includes("const initialPreferences = __OFFIDIA_PREFERENCES__"));
  assert.ok(!bridge.includes("offidia:ai-providers"));
  assert.ok(!bridge.includes("offidia:cloud-auth"));
  assert.ok(!bridge.includes("offidia:plugin-secrets"));
});



test("the host bridge cannot fuse with the engine's final boot() call", () => {
  const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
  assert.ok(build.includes('() => "\\n;" + bridge + close'));
});

test("readable note text is saved and cannot be mistaken for the data block", () => {
  const document = createBlankDocument("Note", "Note.offidia.md");
  const readable = "# Note\n\n\x60\x60\x60\n<!-- OFFIDIA-WORKSPACE-DATA:V1\n\x60\x60\x60";
  const saved = serializeMarkdownWorkspace(document, [], "1.4.1", readable);
  assert.ok(saved.includes(readable));
  assert.equal(parseWorkspace(saved, "Note", "Note").document.docId, document.docId);
});
