import { Notice, Plugin, PluginSettingTab, Setting, TextFileView, WorkspaceLeaf, TFile } from "obsidian";
import OFFIDIA_ENGINE from "../.build/offidia.html";
import { normalizeOffidiaPreferences } from "./preferences";
import { EditorReadiness } from "./editor-readiness";
import { renameWorkspace, safeName, syncPageTree, treeRoot, type PageExport } from "./page-tree";
import { noteIndex, renameInWorkspaceFile, renderEmbed, resolveNote } from "./vault-links";
import { createBlankDocument, obsidianBlockIdForPage, parseWorkspace, serializeMarkdownWorkspace, serializeWorkspace, type OffidiaPluginBlock, type WorkspacePayload } from "./workspace-format";

const VIEW_TYPE_OFFIDIA = "offidia-workspace";
const CHANNEL = "offidia-obsidian";
const PROTOCOL = 1;
const PLUGIN_VERSION = "0.1.7";
interface HostMessage { channel: string; protocol: number; type: string; payload?: Record<string, unknown>; }

export default class OffidiaPlugin extends Plugin {
  private offidiaPreferences: Record<string, string> = {};
  private preferencesSaveTimer: number | null = null;
  private glass = true;
  private zoom = 1;

  async onload(): Promise<void> {
    const saved = await this.loadData();
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      this.offidiaPreferences = normalizeOffidiaPreferences((saved as Record<string, unknown>).preferences);
    }
    this.glass = (saved as { glass?: unknown } | null)?.glass !== false;
    this.zoom = Number((saved as { zoom?: unknown } | null)?.zoom) || 1;
    for (const [id, name, step] of [["zoom-in", "Zoom in", 1], ["zoom-out", "Zoom out", -1], ["zoom-reset", "Reset zoom", 0]] as const) {
      this.addCommand({ id, name, checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(OffidiaView);
        if (view && !checking) this.zoomBy(step, view);
        return !!view;
      } });
    }
    // Links held inside workspaces follow notes that are renamed in Obsidian.
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile) void this.followRename(file, oldPath).catch(error => new Notice("Offidia could not update links: " + errorMessage(error)));
    }));
    this.addSettingTab(new OffidiaSettingTab(this.app, this, () => this.glass, (on) => this.setGlass(on)));
    this.addCommand({ id: "toggle-glass", name: "Toggle glass effect", callback: () => this.setGlass(!this.glass) });
    this.registerView(VIEW_TYPE_OFFIDIA, (leaf: WorkspaceLeaf) => new OffidiaView(
      leaf,
      () => this.createWorkspace(),
      (view) => this.duplicateWorkspace(view),
      () => ({ ...this.offidiaPreferences }),
      (value) => this.persistOffidiaPreferences(value),
      () => this.glass,
      () => this.setGlass(!this.glass),
      () => this.zoom,
      (step, view) => this.zoomBy(step, view)
    ));
    this.registerExtensions(["offidia"], VIEW_TYPE_OFFIDIA);
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (file) void this.routeMarkdownWorkspace(file);
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      const file = leaf?.view instanceof TextFileView ? leaf.view.file : null;
      if (file) void this.routeMarkdownWorkspace(file);
    }));
    this.app.workspace.onLayoutReady(() => {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        const file = leaf.view instanceof TextFileView ? leaf.view.file : null;
        if (file) void this.routeMarkdownWorkspace(file);
      }
    });
    this.addRibbonIcon("file-plus-2", "Create Offidia workspace", () => { void this.createWorkspace(); });
    this.addCommand({ id:"create-workspace", name:"Create new workspace", callback:()=>this.createWorkspace() });
    this.addCommand({ id:"convert-legacy-workspace", name:"Convert active legacy workspace to Markdown", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView);
      if(!view || view.file?.extension!=="offidia") return false;
      if(!checking) void this.convertLegacyWorkspace(view);
      return true;
    }});
    this.addCommand({ id:"create-subpage", name:"Create subpage in active Offidia workspace", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)view.createSubpage(); return true;
    }});
    this.addCommand({ id:"create-root-page", name:"New page in current workspace", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)view.createTopLevelPage(); return true;
    }});
    this.addCommand({ id:"toggle-edit-mode", name:"Toggle editing mode", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)view.toggleMode(); return true;
    }});
    this.addCommand({ id:"save-workspace", name:"Save active workspace", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)void view.save(); return true;
    }});
    this.addCommand({ id:"save-bridge-diagnostics", name:"Show save bridge diagnostics", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false;
      if(!checking)new Notice(view.getSaveDiagnostics(),20000);
      return true;
    }});
    this.addCommand({ id:"copy-current-page-link", name:"Copy link to current Offidia page", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView);
      if(!view || view.file?.extension!=="md") return false;
      if(!checking) void view.copyCurrentPageLink();
      return true;
    }});
  }
  private persistOffidiaPreferences(value: unknown): void {
    const next = normalizeOffidiaPreferences(value);
    if (JSON.stringify(next) === JSON.stringify(this.offidiaPreferences)) return;
    this.offidiaPreferences = next;
    if (this.preferencesSaveTimer !== null) window.clearTimeout(this.preferencesSaveTimer);
    this.preferencesSaveTimer = window.setTimeout(() => {
      this.preferencesSaveTimer = null;
      void this.saveData({ version: 1, preferences: this.offidiaPreferences, glass: this.glass, zoom: this.zoom });
    }, 250);
  }

  onunload(): void {
    if (this.preferencesSaveTimer !== null) {
      window.clearTimeout(this.preferencesSaveTimer);
      this.preferencesSaveTimer = null;
      void this.saveData({ version: 1, preferences: this.offidiaPreferences, glass: this.glass, zoom: this.zoom });
    }
  }

  private readonly routingMarkdown = new WeakSet<WorkspaceLeaf>();
  private async duplicateWorkspace(view: OffidiaView): Promise<void> {
    const source = view.file;
    if (!source) return;
    try {
      if (!await view.saveAndConfirmSnapshot()) return;
      const markdown = source.extension === "md";
      const suffix = markdown ? ".md" : ".offidia";
      const base = markdown ? source.basename.replace(/\.offidia$/i, "") : source.basename;
      const folder = source.path.includes("/") ? source.path.slice(0, source.path.lastIndexOf("/") + 1) : "";
      const ownFolder = markdown && treeRoot(source.path) + "/" === folder;
      const parent = ownFolder ? folder.slice(0, folder.slice(0, -1).lastIndexOf("/") + 1) : folder;
      const name = this.freeFolderName(parent, safeName(base + " copy"));
      const targetPath = parent + (markdown ? name + "/" : "") + name + suffix;
      const parsed = parseWorkspace(view.getViewData(), base, source.path);
      parsed.document.docId = "obsidian-" + crypto.randomUUID().replace(/-/g, "");
      parsed.document.modified = new Date().toISOString();
      const copiedData = markdown
        ? serializeMarkdownWorkspace(parsed.document, parsed.plugins, parsed.engineVersion)
        : serializeWorkspace(parsed.document, parsed.plugins, parsed.engineVersion);
      if (markdown) await this.app.vault.createFolder(parent + name);
      const target = await this.app.vault.create(targetPath, copiedData);
      await view.leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: target.path } });
      new Notice("Workspace copy created: " + target.path);
    } catch (error) {
      new Notice("Could not create workspace copy: " + errorMessage(error));
    }
  }


  private async convertLegacyWorkspace(view: OffidiaView): Promise<void> {
    const sourceFile = view.file;
    if (!sourceFile || sourceFile.extension !== "offidia") return;
    try {
      if (!await view.saveAndConfirmSnapshot()) return;
      const parsed = parseWorkspace(view.getViewData(), sourceFile.basename, sourceFile.path);
      const targetPath = sourceFile.path.replace(/\.offidia$/i, ".offidia.md");
      if (this.app.vault.getAbstractFileByPath(targetPath)) {
        new Notice("Conversion stopped: " + targetPath + " already exists. The original file was not changed.");
        return;
      }
      const content = serializeMarkdownWorkspace(parsed.document, parsed.plugins, parsed.engineVersion);
      const target = await this.app.vault.create(targetPath, content);
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: target.path } });
      new Notice("Converted to Markdown. The original .offidia file was kept as a backup.");
    } catch (error) {
      new Notice("Could not convert the legacy workspace: " + errorMessage(error));
    }
  }

  private setGlass(on: boolean): void {
    this.glass = on;
    void this.saveData({ version: 1, preferences: this.offidiaPreferences, glass: on, zoom: this.zoom });
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_OFFIDIA)) {
      if (leaf.view instanceof OffidiaView) leaf.view.applyGlass();
    }
  }

  private zoomBy(step: number, from: OffidiaView): void {
    const levels = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];
    const next = step === 0 ? 1
      : step > 0 ? levels.find(level => level > this.zoom + 0.001) ?? 2.5
      : [...levels].reverse().find(level => level < this.zoom - 0.001) ?? 0.5;
    this.zoom = next;
    void this.saveData({ version: 1, preferences: this.offidiaPreferences, glass: this.glass, zoom: next });
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_OFFIDIA)) {
      if (leaf.view instanceof OffidiaView) leaf.view.applyZoom(leaf.view === from);
    }
  }

  private async followRename(file: TFile, oldPath: string): Promise<void> {
    const oldName = oldPath.slice(oldPath.lastIndexOf("/") + 1);
    const isNote = file.extension === "md";
    const oldBase = isNote ? oldName.replace(/\.md$/i, "") : oldName;
    const base = isNote ? file.basename : file.name;
    // A move keeps the name, and an ambiguous name may mean another file.
    if (oldBase === base || /^Untitled( \d+)?$/.test(oldBase) || this.app.vault.getFiles().some(other => other !== file && other.name === oldName)) return;
    const names = [oldBase, isNote ? oldPath.replace(/\.md$/i, "") : oldPath];
    const open = new Set<string>();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_OFFIDIA)) {
      if (!(leaf.view instanceof OffidiaView) || !leaf.view.file) continue;
      open.add(leaf.view.file.path);
      leaf.view.renameLinks(names, base);
    }
    for (const note of this.app.vault.getMarkdownFiles()) {
      if (!open.has(note.path) && this.app.metadataCache.getFileCache(note)?.frontmatter?.["offidia-workspace"]) {
        await renameInWorkspaceFile(this.app, note, names, base);
      }
    }
  }

  private freeFolderName(parent: string, wanted: string): string {
    let name = wanted, index = 2;
    while (this.app.vault.getAbstractFileByPath(parent + name) || this.app.vault.getAbstractFileByPath(parent + name + ".md")) {
      name = wanted + " " + index++;
    }
    return name;
  }

  private async createWorkspace(): Promise<void> {
    const title = this.freeFolderName("", "Workspace");
    const path = title + "/" + title + ".md";
    try {
      const document = createBlankDocument(title, path);
      (document.pages[0] as { title: string }).title = "Untitled";
      document.docId = "obsidian-" + crypto.randomUUID().replace(/-/g, "");
      await this.app.vault.createFolder(title);
      const file = await this.app.vault.create(path, serializeMarkdownWorkspace(document, [], "1.4.1"));
      const leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: file.path } });
    } catch (error) {
      new Notice("Could not create an Offidia workspace: " + errorMessage(error));
    }
  }

  private async routeMarkdownWorkspace(file: TFile): Promise<void> {
    if (file.extension !== "md") return;

    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const pageId = frontmatter?.["offidia-page-id"];
    const workspaceFile = frontmatter?.["offidia-workspace-file"];
    if (typeof pageId === "string" && typeof workspaceFile === "string") {
      if (!(this.app.vault.getAbstractFileByPath(workspaceFile) instanceof TFile)) return;
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        if (!(leaf.view instanceof TextFileView) || leaf.view.file?.path !== file.path || this.routingMarkdown.has(leaf)) continue;
        this.routingMarkdown.add(leaf);
        try {
          await leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: workspaceFile } }, { subpath: "#^" + obsidianBlockIdForPage(pageId) });
        } finally {
          this.routingMarkdown.delete(leaf);
        }
      }
      return;
    }
    const workspaceFlag = frontmatter?.["offidia-workspace"];
    let marked = workspaceFlag === true
      || workspaceFlag === "true"
      || workspaceFlag === 1
      || workspaceFlag === "1"
      || workspaceFlag === "yes";
    if (!marked) {
      try {
        const source = await this.app.vault.cachedRead(file);
        const markdownSource = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
        const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdownSource);
        marked = !!header && /^offidia-workspace:\s*(?:true|1|yes)\s*$/im.test(header[1]);
      } catch {
        return;
      }
    }
    if (!marked) return;

    // file-open can fire before Markdown has attached its TFile to the leaf.
    // Retry briefly and also retry on active-leaf-change instead of leaving
    // the workspace stranded in the plain Markdown guide/index view.
    for (let attempt = 0; attempt < 8; attempt++) {
      const leaves = this.app.workspace.getLeavesOfType("markdown")
        .filter((leaf) => leaf.view instanceof TextFileView && leaf.view.file?.path === file.path);
      if (leaves.length > 0) {
        for (const leaf of leaves) {
          if (this.routingMarkdown.has(leaf)) continue;
          this.routingMarkdown.add(leaf);
          try {
            const ephemeralState = leaf.view.getEphemeralState();
            await leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: file.path } }, ephemeralState);
          } catch (error) {
            new Notice("Could not open Offidia Markdown workspace: " + errorMessage(error));
          } finally {
            this.routingMarkdown.delete(leaf);
          }
        }
        return;
      }
      if (attempt < 7) await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
    }
  }
}

class OffidiaView extends TextFileView {
  private frame: HTMLIFrameElement | null=null;
  private root: HTMLDivElement | null=null;
  private engineVersion="unknown";
  private lastError="";
  private initialSavePending=false;
  private loading=false;
  private themeObserver: MutationObserver | null = null;
  private readonly snapshotWaiters = new Map<string, (payload: Record<string, unknown> | null) => void>();
  private snapshotSequence = 0;
  private readonly editorReadiness = new EditorReadiness();
  private frameGeneration = 0;
  private saveInFlight: Promise<boolean> | null = null;
  private saveQueued = false;
  private lastSnapshotRevision = -1;
  private treePages: PageExport[] = [];
  private treeTimer: number | null = null;
  private pendingTree: { file: TFile; id: string; title: string; pages: PageExport[] } | null = null;
  private pagePaths = new Map<string, string>();
  private highlighted: Element | null = null;
  private static treeQueue: Promise<void> = Promise.resolve();
  private frameFilePath = "";
  private readonly persistedDataByPath = new Map<string, string>();
  private pendingViewData: { data: string; clear: boolean; filePath: string } | null = null;
  private switchingFile = false;
  private switchPromise: Promise<void> | null = null;
  private currentPageId = "";
  private pendingPageBlockId = "";
  private ephemeralState: Record<string, unknown> = {};
  private snapshottingForSave = false;
  private bridgeReady=false;
  private lastHostMessageType="none";
  private lastHostMessageAt=0;
  private readonly hostMessageCounts=new Map<string,number>();
  private saveAttempts=0;
  private snapshotResponses=0;
  private lastSaveResult="not attempted";
  private lastSaveError="";
  private lastSavedPath="";
  private readonly onWindowMessage=(event:MessageEvent<HostMessage>):void=>{
    if(!this.frame||event.source!==this.frame.contentWindow)return;
    const message=event.data;
    if(!message||message.channel!==CHANNEL||message.protocol!==PROTOCOL)return;
    this.lastHostMessageType=message.type;
    this.lastHostMessageAt=Date.now();
    this.hostMessageCounts.set(message.type,(this.hostMessageCounts.get(message.type)??0)+1);
    switch(message.type){
      case "ready":
        this.bridgeReady=true;
        this.engineVersion=stringValue(message.payload?.engineVersion,"unknown");
        this.postToFrame("host-connected",{pluginVersion:PLUGIN_VERSION,viewType:VIEW_TYPE_OFFIDIA});
        this.loadIntoFrame(); break;
      case "loaded":
        this.lastSaveResult="workspace loaded from vault";
        this.lastSavedPath=this.file?.path??"";
        this.engineVersion=stringValue(message.payload?.engineVersion,this.engineVersion);
        this.loading=false;
        this.editorReadiness.markReady(this.frameGeneration);
        if(this.initialSavePending)this.initialSavePending=false;
        this.openPendingPage();
        this.applyGlass();
        this.applyZoom();
        this.sendNoteIndex();
        this.postToFrame("snapshot");
        void this.save(); // brings files made by older versions up to date
        break;
      case "preferences-changed": this.persistPreferences(message.payload?.preferences); break;
      case "changed": if(!this.loading && !this.switchingFile) void this.save(); break;
      case "state": {
        const requestId = stringValue(message.payload?.requestId, "");
        if (requestId) {
          if (this.snapshotWaiters.has(requestId)) {
            this.snapshotResponses++;
            this.resolveSnapshotWaiter(requestId, message.payload ?? null);
          }
        } else {
          this.acceptSnapshot(message.payload);
        }
        break;
      }
      case "page-opened": this.currentPageId=stringValue(message.payload?.pageId,this.currentPageId); this.highlightPage(); break;
      case "zoom": this.zoomBy(Number(message.payload?.step)||0,this); break;
      case "wiki-open": {
        const target=stringValue(message.payload?.target,"");
        if(target)void this.app.workspace.openLinkText(target,this.file?.path??"",message.payload?.newLeaf===true);
        break;
      }
      case "open-url": {
        const url=stringValue(message.payload?.target,"");
        if(/^https?:\/\//i.test(url))window.open(url);
        break;
      }
      case "wiki-embed": void this.sendEmbed(stringValue(message.payload?.target,"")); break;
      case "save-now": void this.save(); break;
      case "save-as": this.duplicateWorkspaceAction(this); break;
      case "error": {
        const wasLoading = this.loading;
        this.loading = false;
        if (wasLoading) this.editorReadiness.markFailed(this.frameGeneration);
        this.showError(stringValue(message.payload?.message,"The Offidia engine reported an error."));
        const requestId=stringValue(message.payload?.requestId,"");
        if(requestId)this.resolveSnapshotWaiter(requestId,null);
        break;
      }
    }
  };
  private readonly createWorkspaceAction: () => void;
  private readonly duplicateWorkspaceAction: (view: OffidiaView) => void;
  private readonly getPreferences: () => Record<string, string>;
  private readonly persistPreferences: (value: unknown) => void;
  constructor(
    leaf: WorkspaceLeaf,
    createWorkspaceAction: () => void,
    duplicateWorkspaceAction: (view: OffidiaView) => void,
    getPreferences: () => Record<string, string>,
    persistPreferences: (value: unknown) => void,
    private readonly glassOn: () => boolean,
    private readonly toggleGlass: () => void,
    private readonly zoomLevel: () => number,
    private readonly zoomBy: (step: number, view: OffidiaView) => void
  ) {
    super(leaf);
    this.createWorkspaceAction = createWorkspaceAction;
    this.duplicateWorkspaceAction = duplicateWorkspaceAction;
    this.getPreferences = getPreferences;
    this.persistPreferences = persistPreferences;
  }
  getViewType():string{return VIEW_TYPE_OFFIDIA;}
  getDisplayText():string{return this.file?this.file.basename.replace(/\.offidia$/i,""):"Offidia";}
  getIcon():string{return "layout-dashboard";}
  override getEphemeralState(): Record<string, unknown> {
    return { ...super.getEphemeralState(), ...this.ephemeralState };
  }
  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    this.ephemeralState = typeof state === "object" && state !== null && !Array.isArray(state)
      ? { ...(state as Record<string, unknown>) }
      : {};
    const subpath = typeof this.ephemeralState.subpath === "string" ? this.ephemeralState.subpath : "";
    const match = /^#?\^(.+)$/.exec(subpath);
    this.pendingPageBlockId = match ? match[1] : "";
    this.openPendingPage();
  }
  async onOpen():Promise<void>{
    this.contentEl.empty();this.contentEl.addClass("offidia-view-container");
    this.root=this.contentEl.createDiv({cls:"offidia-view-root"});
    this.addAction("plus","Create another Offidia workspace",()=>this.createWorkspaceAction());
    this.addAction("file-plus","New page in this workspace",()=>this.createTopLevelPage());
    this.addAction("sparkles","Glass effect on or off",()=>this.toggleGlass());
    window.addEventListener("message",this.onWindowMessage);
    this.themeObserver = new MutationObserver(() => this.syncTheme());
    this.themeObserver.observe(document.body, { attributes:true, attributeFilter:["class"] });
    this.registerEvent(this.app.vault.on("rename",(file,oldPath)=>{
      const saved=this.persistedDataByPath.get(oldPath);
      if(saved!==undefined){this.persistedDataByPath.delete(oldPath);this.persistedDataByPath.set(file.path,saved);}
      if(oldPath===this.frameFilePath)this.frameFilePath=file.path;
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change",()=>this.highlightPage()));
    // The explorer marks the workspace file when it opens; this runs after it.
    this.registerEvent(this.app.workspace.on("file-open",()=>window.setTimeout(()=>this.highlightPage(),0)));
    for(const event of ["create","delete"] as const)this.registerEvent(this.app.vault.on(event as "create",()=>this.sendNoteIndex()));
    this.registerEvent(this.app.vault.on("rename",()=>this.sendNoteIndex()));
    this.registerEvent(this.app.vault.on("modify",file=>{if(this.embedded.has(file.path))this.postToFrame("wiki-stale",{});}));
    this.createFrame();
  }
  async onClose():Promise<void>{
    if(this.switchPromise)await this.switchPromise;
    if(this.frame)await this.saveFreshSnapshot(undefined,false);
    await this.flushTreeSync();
    window.removeEventListener("message",this.onWindowMessage);
    this.highlighted?.classList.remove("is-active");this.highlighted=null;
    this.themeObserver?.disconnect();this.themeObserver=null;
    this.frame?.remove();this.frame=null;this.root?.remove();this.root=null;
  }
  getViewData():string{return this.data;}
  setViewData(data:string,clear:boolean):void {
    const filePath=this.file?.path??"";
    if(this.frame && filePath && this.frameFilePath===filePath && data===this.persistedDataByPath.get(filePath)) {
      this.data=data;
      return;
    }
    if(this.frame && this.frameFilePath && filePath && this.frameFilePath!==filePath) {
      this.pendingViewData={data,clear,filePath};
      if(!this.switchingFile) {
        this.switchingFile=true;
        const oldPath=this.frameFilePath, oldFrame=this.frame, oldGeneration=this.frameGeneration;
        this.switchPromise=this.persistCurrentFrameBeforeSwitch(oldPath,oldFrame,oldGeneration)
          .catch(error=>new Notice("Could not preserve the previous Offidia workspace: "+errorMessage(error),10000))
          .then(()=>{
            this.switchingFile=false;
            this.switchPromise=null;
            const pending=this.pendingViewData;
            this.pendingViewData=null;
            if(pending)this.installViewData(pending.data,pending.clear,pending.filePath);
          });
      }
      return;
    }
    this.installViewData(data,clear,filePath);
  }
  private installViewData(data:string,clear:boolean,filePath:string):void {
    this.data=data;
    this.frameFilePath=filePath;
    if(filePath)this.persistedDataByPath.set(filePath,data);
    this.initialSavePending=clear&&data.trim().length===0;
    this.createFrame();
  }
  clear():void {
    this.installViewData("",true,this.file?.path??"");
  }
  // Waits briefly so that typing a page title does not rename its file on every keystroke.
  private scheduleTreeSync(file:TFile|null):void {
    if(!file || file.extension!=="md" || this.treePages.length===0)return;
    let id="", title="";
    try {
      const document=parseWorkspace(this.data,"Untitled",file.path).document;
      id=String(document.docId??"");
      title=String(document.title??"");
    } catch { return; }
    this.pendingTree={file,id,title,pages:this.treePages};
    if(this.treeTimer!==null)window.clearTimeout(this.treeTimer);
    this.treeTimer=window.setTimeout(()=>void this.flushTreeSync(),1000);
  }
  private flushTreeSync():Promise<void> {
    if(this.treeTimer!==null){window.clearTimeout(this.treeTimer);this.treeTimer=null;}
    const job=this.pendingTree;
    this.pendingTree=null;
    if(job) OffidiaView.treeQueue=OffidiaView.treeQueue
      .then(async()=>{
        if(this.saveInFlight)await this.saveInFlight;
        const sync=()=>syncPageTree(this.app,job.file.path,job.id,job.pages);
        // Sync first so that leftovers from older layouts are gone before anything is renamed.
        let paths=await sync();
        if(await renameWorkspace(this.app,job.file,job.id,job.title)) paths=await sync();
        if(this.file===job.file){this.pagePaths=paths;this.highlightPage();}
      })
      .catch(error=>{new Notice("Offidia saved the workspace but could not update its page files: "+errorMessage(error),10000);});
    return OffidiaView.treeQueue;
  }
  // Marks the open page in the file explorer. revealInFolder is avoided: it moves focus to the explorer,
  // after which Obsidian no longer treats this view as active.
  private highlightPage():void {
    const path=this.pagePaths.get(this.currentPageId);
    const active=!!this.file && this.app.workspace.getMostRecentLeaf()===this.leaf;
    if(active && !path)return; // the new page has no file yet; the next sync calls again
    this.highlighted?.classList.remove("is-active");this.highlighted=null;
    if(!active || !path || !this.file)return;
    for(const leaf of this.app.workspace.getLeavesOfType("file-explorer")) {
      // Not part of the public API, so every step tolerates it being absent.
      const items=(leaf.view as unknown as {fileItems?:Record<string,{selfEl?:HTMLElement;setCollapsed?:(collapsed:boolean)=>void}>}).fileItems;
      const row=items?.[path]?.selfEl;
      if(!items || !row)continue;
      const parts=path.split("/");
      for(let depth=1;depth<parts.length;depth++)items[parts.slice(0,depth).join("/")]?.setCollapsed?.(false);
      for(const known of [this.file.path,...this.pagePaths.values()])items[known]?.selfEl?.classList.remove("is-active","has-focus");
      row.classList.add("is-active");this.highlighted=row;
    }
  }
  applyZoom(announce=false):void{
    const zoom=this.zoomLevel();
    if(this.frame)this.frame.style.zoom=String(zoom);
    if(announce)this.postToFrame("zoom-changed",{zoom});
  }
  renameLinks(names:string[],to:string):void{this.postToFrame("wiki-rename",{names,to});}
  private indexTimer:number|null=null;
  private readonly embedded=new Set<string>();
  private sendNoteIndex():void{
    if(this.indexTimer!==null)window.clearTimeout(this.indexTimer);
    this.indexTimer=window.setTimeout(()=>{this.indexTimer=null;this.postToFrame("wiki-index",{notes:noteIndex(this.app,this.file?.path??"")});},200);
  }
  private async sendEmbed(target:string):Promise<void>{
    const source=this.file?.path??"";
    const found=resolveNote(this.app,target,source);
    if(found)this.embedded.add(found.path);
    try { this.postToFrame("wiki-embed-result",await renderEmbed(this.app,this,source,target)); }
    catch(error) { this.postToFrame("wiki-embed-result",{target,html:"<p>Could not show this note.</p>"}); console.warn("Offidia embed",error); }
  }
  applyGlass():void{this.postToFrame("set-glass",{on:this.glassOn()});}
  requestSnapshot():void{this.postToFrame("snapshot");}

  async save(clear?: boolean): Promise<void> {
    await this.saveFreshSnapshot(clear);
  }

  async saveAndConfirmSnapshot(): Promise<boolean> {
    return this.saveFreshSnapshot();
  }

  getSaveDiagnostics():string {
    const messages=[...this.hostMessageCounts.entries()].map(([type,count])=>type+":"+count).join(", ")||"none";
    const lastMessage=this.lastHostMessageAt?this.lastHostMessageType+" at "+new Date(this.lastHostMessageAt).toLocaleTimeString():"none";
    return [
      "Offidia save bridge diagnostics",
      "Plugin version: "+PLUGIN_VERSION,
      "Workspace file: "+(this.file?.path??"none"),
      "Iframe: "+(this.frame?"present":"missing")+" (generation "+this.frameGeneration+")",
      "Frame file path: "+(this.frameFilePath||"none"),
      "Bridge ready: "+(this.bridgeReady?"yes":"no"),
      "Editor loading: "+(this.loading?"yes":"no"),
      "Workspace switching: "+(this.switchingFile?"yes":"no"),
      "Last iframe message: "+lastMessage,
      "Message counts: "+messages,
      "Save attempts: "+this.saveAttempts,
      "Snapshot responses: "+this.snapshotResponses,
      "Last save result: "+this.lastSaveResult,
      "Last saved file: "+(this.lastSavedPath||"none"),
      "Last save error: "+(this.lastSaveError||"none")
    ].join("\n");
  }

  private saveFreshSnapshot(_clear?: boolean, reportFailure = true): Promise<boolean> {
    if(this.saveInFlight) {
      this.saveQueued=true;
      return this.saveInFlight;
    }
    const operation=this.performFreshSnapshotSave(reportFailure);
    this.saveInFlight=operation;
    void operation.finally(()=>{
      if(this.saveInFlight===operation) {
        this.saveInFlight=null;
        if(this.saveQueued) {
          this.saveQueued=false;
          void this.saveFreshSnapshot(undefined,reportFailure);
        }
      }
    });
    return operation;
  }

  private async performFreshSnapshotSave(reportFailure:boolean):Promise<boolean> {
    const targetFile=this.file;
    let targetPath=targetFile?.path??"";
    const frame=this.frame;
    const generation=this.frameGeneration;
    this.saveAttempts++;
    if(!targetFile)return this.failSave("No active Obsidian workspace file is attached to this view.",reportFailure);
    if(!frame)return this.failSave("The Offidia iframe is missing; reopen the workspace before saving.",reportFailure);
    if(!targetPath)return this.failSave("The active workspace has no vault file path.",reportFailure);
    if(this.switchingFile)return this.failSave("A workspace switch is still in progress. Retry after the new workspace appears.",reportFailure);
    if(targetPath!==this.frameFilePath)return this.failSave("The active vault file and iframe file do not match. Save was refused to avoid writing to the wrong workspace.",reportFailure);
    this.snapshottingForSave=true;
    try {
      const payload=await this.captureSnapshotPayload(frame,generation,2500);
      targetPath=targetFile.path; // the workspace may have been renamed meanwhile
      if(!payload || frame!==this.frame || generation!==this.frameGeneration || targetPath!==this.frameFilePath) {
        throw new Error("The current editor did not return a fresh snapshot.");
      }
      const next=this.serializeSnapshotPayload(payload,targetFile.path);
      const baseline=this.persistedDataByPath.get(targetPath) ?? await this.app.vault.read(targetFile);
      const current=await this.app.vault.read(targetFile);
      if(current!==baseline && current!==next) {
        const recovery=await this.createRecoveryCopy(targetFile,next);
        throw new Error("The vault file changed outside Offidia. Your editor snapshot was preserved in "+recovery+"; the external edit was not overwritten.");
      }
      // Recorded before writing, because the modify event can arrive before modify() resolves.
      this.persistedDataByPath.set(targetPath,next);
      try {
        if(current!==next)await this.app.vault.modify(targetFile,next);
      } catch(error) {
        this.persistedDataByPath.set(targetPath,current);
        throw error;
      }
      this.lastSaveResult="saved";
      this.lastSaveError="";
      this.lastSavedPath=targetPath;
      if(this.file?.path===targetPath && this.frame===frame) {
        this.data=next;
        this.clearError();
      }
      this.postToFrame("save-complete",{revision:this.lastSnapshotRevision});
      this.scheduleTreeSync(targetFile);
      return true;
    } catch(error) {
      return this.failSave(errorMessage(error),reportFailure);
    } finally {
      this.snapshottingForSave=false;
    }
  }

  private async persistCurrentFrameBeforeSwitch(path:string,frame:HTMLIFrameElement,generation:number):Promise<void> {
    const oldFile=this.app.vault.getAbstractFileByPath(path);
    if(!(oldFile instanceof TFile))return;
    if(this.saveInFlight)await this.saveInFlight.catch(()=>false);
    if(frame!==this.frame || generation!==this.frameGeneration)return;
    let content=this.data;
    let revision=-1;
    try {
      const payload=await this.captureSnapshotPayload(frame,generation,2500);
      if(payload) {
        content=this.serializeSnapshotPayload(payload,oldFile.path);
        revision=this.lastSnapshotRevision;
      }
    } catch(error) {
      new Notice("The final Offidia snapshot failed; preserving the last confirmed editor data instead: "+errorMessage(error),10000);
    }
    if(!content)return;
    const baseline=this.persistedDataByPath.get(path) ?? content;
    const current=await this.app.vault.read(oldFile);
    if(current!==content) {
      if(current!==baseline) {
        const recovery=await this.createRecoveryCopy(oldFile,content);
        new Notice("The previous workspace changed outside Offidia. Its editor snapshot was preserved as "+recovery+"; the external file was not overwritten.",10000);
        this.persistedDataByPath.set(recovery,content);
        return;
      }
      await this.app.vault.modify(oldFile,content);
    }
    this.persistedDataByPath.set(path,content);
    this.data=content;
    this.scheduleTreeSync(oldFile);
    this.lastSaveResult="saved before switching workspaces";
    this.lastSaveError="";
    this.lastSavedPath=path;
    this.postToFrame("save-complete",{revision});
  }

  private failSave(message:string,reportFailure:boolean):false {
    this.lastSaveResult="failed";
    this.lastSaveError=message;
    this.postToFrame("save-failed",{message});
    if(reportFailure)new Notice("Offidia could not save to the Obsidian vault: "+message,10000);
    return false;
  }

  private async createRecoveryCopy(source:TFile,content:string):Promise<string> {
    const suffix=source.extension==="md"?".offidia.md":".offidia";
    const base=source.path.replace(/(\.offidia)?\.md$/i,"").replace(/\.offidia$/i,"");
    let path=base+" (Offidia recovery)"+suffix, index=2;
    while(this.app.vault.getAbstractFileByPath(path))path=base+" (Offidia recovery "+index+++")"+suffix;
    const recovery=await this.app.vault.create(path,content);
    return recovery.path;
  }

  private async captureSnapshotPayload(frame:HTMLIFrameElement,generation:number,timeoutMs=2500):Promise<Record<string,unknown>|null> {
    if(!frame.contentWindow || frame!==this.frame)return null;
    const ready=await this.editorReadiness.wait(generation,8000);
    if(!ready || generation!==this.frameGeneration || frame!==this.frame || !frame.contentWindow)return null;
    const requestId="snapshot-"+(++this.snapshotSequence);
    return new Promise(resolve=>{
      let settled=false;
      const finish=(payload:Record<string,unknown>|null)=>{
        if(settled)return;
        settled=true;
        window.clearTimeout(timer);
        this.snapshotWaiters.delete(requestId);
        resolve(payload);
      };
      const timer=window.setTimeout(()=>finish(null),timeoutMs);
      this.snapshotWaiters.set(requestId,finish);
      frame.contentWindow?.postMessage({channel:CHANNEL,protocol:PROTOCOL,type:"snapshot",payload:{requestId}},"*");
    });
  }

  private serializeSnapshotPayload(payload:Record<string,unknown>,path:string):string {
    if(payload.encrypted===true)throw new Error("Encrypted Offidia workspaces cannot be saved by this build.");
    const document=payload.document;
    if(!document || typeof document!=="object" || !Array.isArray((document as WorkspacePayload["document"]).pages)) {
      throw new Error("The Offidia engine returned an invalid document snapshot.");
    }
    const plugins=normalizePluginPayload(payload.plugins);
    const engineVersion=stringValue(payload.engineVersion,this.engineVersion);
    this.lastSnapshotRevision=typeof payload.revision==="number" && Number.isFinite(payload.revision) ? payload.revision : -1;
    this.currentPageId=stringValue(payload.pageId,stringValue((document as WorkspacePayload["document"]).home,""));
    this.persistPreferences(payload.preferences);
    this.treePages=Array.isArray(payload.pages)?payload.pages as PageExport[]:[];
    return path.endsWith(".md")
      ? serializeMarkdownWorkspace(document as WorkspacePayload["document"],plugins,engineVersion)
      : serializeWorkspace(document as WorkspacePayload["document"],plugins,engineVersion);
  }

  private async captureSnapshot(timeoutMs=2500):Promise<boolean> {
    const frame=this.frame, generation=this.frameGeneration;
    if(!frame)return false;
    const payload=await this.captureSnapshotPayload(frame,generation,timeoutMs);
    if(!payload || frame!==this.frame || generation!==this.frameGeneration)return false;
    try {
      this.data=this.serializeSnapshotPayload(payload,this.file?.path??"");
      return true;
    } catch(error) {
      this.showError(errorMessage(error));
      return false;
    }
  }

  private resolveSnapshotWaiter(requestId:string,payload:Record<string,unknown>|null):void {
    this.snapshotWaiters.get(requestId)?.(payload);
  }
  toggleMode():void{this.postToFrame("toggle-mode");}
  createSubpage():void{this.postToFrame("create-subpage");}
  createTopLevelPage():void{this.postToFrame("create-root-page");}
  private createFrame():void{
    if(!this.root)return;
    this.frameGeneration=this.editorReadiness.begin();
    this.loading=true;
    for(const finish of [...this.snapshotWaiters.values()])finish(null);
    this.frame?.remove();this.frame=null;
    const frame=document.createElement("iframe");
    frame.className="offidia-view-frame";frame.title="";
    frame.setAttribute("sandbox","allow-scripts allow-forms allow-downloads");
    frame.setAttribute("referrerpolicy","no-referrer");
    const theme=this.getObsidianTheme();
    frame.style.colorScheme=theme;
    const encodedPreferences = JSON.stringify(this.getPreferences())
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029")
    frame.srcdoc=OFFIDIA_ENGINE
      .replace("__OFFIDIA_THEME__",theme)
      .replace("__OFFIDIA_PREFERENCES__",() => encodedPreferences);
    this.frame=frame;this.root.empty();this.root.appendChild(frame);
  }
  private getObsidianTheme():"dark"|"light"{return document.body.classList.contains("theme-dark")?"dark":"light";}
  private syncTheme():void{const theme=this.getObsidianTheme();if(this.frame)this.frame.style.colorScheme=theme;this.postToFrame("set-theme",{theme});}
  private loadIntoFrame():void{
    try{
      const title=(this.file?.basename??"Untitled").replace(/\.offidia$/i,""), stableId=this.file?.path??title;
      const workspace=parseWorkspace(this.data,title,stableId);
      this.engineVersion=workspace.engineVersion??this.engineVersion;
      this.currentPageId=typeof workspace.document.home === "string" ? workspace.document.home : "";
      this.loading=true;this.postToFrame("load",{document:workspace.document,plugins:workspace.plugins,preferences:this.getPreferences()});
    }catch(error){this.loading=false;this.editorReadiness.markFailed(this.frameGeneration);this.showError(errorMessage(error));}
  }
  private acceptSnapshot(payload:Record<string,unknown>|undefined):boolean {
    if(!payload || this.loading || this.switchingFile)return false;
    try {
      this.data=this.serializeSnapshotPayload(payload,this.file?.path??"");
      this.clearError();
      this.scheduleTreeSync(this.file);
      return true;
    } catch(error) {
      this.showError(errorMessage(error));
      return false;
    }
  }
  private openPendingPage(): void {
    if (!this.pendingPageBlockId || this.loading || !this.frame?.contentWindow) return;
    try {
      const title=(this.file?.basename??"Untitled").replace(/\.offidia$/i,""), stableId=this.file?.path??title;
      const workspace=parseWorkspace(this.data,title,stableId);
      const page=workspace.document.pages.find((entry) => {
        if (typeof entry !== "object" || entry === null) return false;
        const id=(entry as Record<string,unknown>).id;
        return typeof id === "string" && obsidianBlockIdForPage(id) === this.pendingPageBlockId;
      }) as Record<string,unknown> | undefined;
      this.pendingPageBlockId = "";
      if (page && typeof page.id === "string") {
        this.postToFrame("open-page",{pageId:page.id});
      }
    } catch (error) {
      this.pendingPageBlockId = "";
      this.showError(errorMessage(error));
    }
  }
  async copyCurrentPageLink(): Promise<void> {
    if (!this.file || this.file.extension !== "md") return;
    if (!await this.captureSnapshot()) {
      new Notice("Offidia could not confirm the current page. No link was copied.");
      return;
    }
    if (!this.currentPageId) {
      new Notice("Offidia has not reported the current page yet.");
      return;
    }
    const subpath = "#^" + obsidianBlockIdForPage(this.currentPageId);
    const link = this.app.fileManager.generateMarkdownLink(this.file, "", subpath);
    try {
      await navigator.clipboard.writeText(link);
      new Notice("Copied link to the current Offidia page.");
    } catch (error) {
      new Notice("Could not copy the Offidia page link: " + errorMessage(error));
    }
  }
  private postToFrame(type:string,payload:Record<string,unknown>={}):void{
    this.frame?.contentWindow?.postMessage({channel:CHANNEL,protocol:PROTOCOL,type,payload},"*");
  }
  private showError(message:string):void{
    if(message===this.lastError)return;this.lastError=message;new Notice("Offidia: "+message,10000);
    if(this.root){
      let notice=this.root.querySelector<HTMLDivElement>(".offidia-view-error");
      if(!notice)notice=this.root.createDiv({cls:"offidia-view-error",attr:{role:"alert"}});
      notice.setText(message);
    }
  }
  private clearError():void{this.lastError="";this.root?.querySelector(".offidia-view-error")?.remove();}
}
function normalizePluginPayload(value:unknown):OffidiaPluginBlock[]{
  if(!Array.isArray(value))return [];
  return value.filter((entry):entry is OffidiaPluginBlock=>typeof entry==="object"&&entry!==null&&typeof(entry as OffidiaPluginBlock).text==="string"&&(entry as OffidiaPluginBlock).text.length>0)
    .map(entry=>({text:entry.text,off:entry.off===true}));
}
function stringValue(value:unknown,fallback:string):string{return typeof value==="string"&&value.length>0?value:fallback;}
function errorMessage(error:unknown):string{return error instanceof Error?error.message:String(error);}

class OffidiaSettingTab extends PluginSettingTab {
  constructor(app: Plugin["app"], plugin: Plugin, private readonly glassOn: () => boolean, private readonly setGlass: (on: boolean) => void) {
    super(app, plugin);
  }
  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Glass effect")
      .setDesc("Frosted menus, soft colour glows and smooth motion in the Offidia editor.")
      .addToggle(toggle => toggle.setValue(this.glassOn()).onChange(value => this.setGlass(value)));
  }
}
