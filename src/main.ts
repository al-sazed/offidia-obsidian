import { Notice, Plugin, TextFileView, WorkspaceLeaf, TFile } from "obsidian";
import OFFIDIA_ENGINE from "../.build/offidia.html";
import { normalizeOffidiaPreferences } from "./preferences";
import { EditorReadiness } from "./editor-readiness";
import { createBlankDocument, obsidianBlockIdForPage, parseWorkspace, serializeMarkdownWorkspace, serializeWorkspace, type OffidiaPluginBlock, type WorkspacePayload } from "./workspace-format";

const VIEW_TYPE_OFFIDIA = "offidia-workspace";
const CHANNEL = "offidia-obsidian";
const PROTOCOL = 1;
interface HostMessage { channel: string; protocol: number; type: string; payload?: Record<string, unknown>; }

export default class OffidiaPlugin extends Plugin {
  private offidiaPreferences: Record<string, string> = {};
  private preferencesSaveTimer: number | null = null;

  async onload(): Promise<void> {
    const saved = await this.loadData();
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      this.offidiaPreferences = normalizeOffidiaPreferences((saved as Record<string, unknown>).preferences);
    }
    this.registerView(VIEW_TYPE_OFFIDIA, (leaf: WorkspaceLeaf) => new OffidiaView(
      leaf,
      () => this.createWorkspace(),
      (view) => this.duplicateWorkspace(view),
      () => ({ ...this.offidiaPreferences }),
      (value) => this.persistOffidiaPreferences(value)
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
    this.addCommand({ id:"create-root-page", name:"Create top-level page in active Offidia workspace", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)view.createTopLevelPage(); return true;
    }});
    this.addCommand({ id:"toggle-edit-mode", name:"Toggle editing mode", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)view.toggleMode(); return true;
    }});
    this.addCommand({ id:"save-workspace", name:"Save active workspace", checkCallback:(checking)=>{
      const view=this.app.workspace.getActiveViewOfType(OffidiaView); if(!view)return false; if(!checking)void view.save(); return true;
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
      void this.saveData({ version: 1, preferences: this.offidiaPreferences });
    }, 250);
  }

  onunload(): void {
    if (this.preferencesSaveTimer !== null) {
      window.clearTimeout(this.preferencesSaveTimer);
      this.preferencesSaveTimer = null;
      void this.saveData({ version: 1, preferences: this.offidiaPreferences });
    }
  }

  private readonly routingMarkdown = new WeakSet<WorkspaceLeaf>();
  private async duplicateWorkspace(view: OffidiaView): Promise<void> {
    const source = view.file;
    if (!source) return;
    try {
      if (!await view.saveAndConfirmSnapshot()) return;
      const markdown = source.extension === "md";
      const suffix = markdown ? ".offidia.md" : ".offidia";
      const base = markdown ? source.basename.replace(/\.offidia$/i, "") : source.basename;
      const folder = source.path.includes("/") ? source.path.slice(0, source.path.lastIndexOf("/") + 1) : "";
      let name = base + " copy";
      let targetPath = folder + name + suffix;
      let index = 2;
      while (this.app.vault.getAbstractFileByPath(targetPath)) {
        name = base + " copy " + index++;
        targetPath = folder + name + suffix;
      }
      const parsed = parseWorkspace(view.getViewData(), base, source.path);
      parsed.document.docId = "obsidian-" + crypto.randomUUID().replace(/-/g, "");
      parsed.document.modified = new Date().toISOString();
      const copiedData = markdown
        ? serializeMarkdownWorkspace(parsed.document, parsed.plugins, parsed.engineVersion)
        : serializeWorkspace(parsed.document, parsed.plugins, parsed.engineVersion);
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

  private async createWorkspace(): Promise<void> {
    let title = "Untitled", path = title + ".offidia.md", suffix = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      title = "Untitled " + suffix++;
      path = title + ".offidia.md";
    }
    try {
      const document = createBlankDocument(title, path);
      const content = serializeMarkdownWorkspace(document, [], "1.4.1");
      const file = await this.app.vault.create(path, content);
      const leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_OFFIDIA, state: { file: file.path } });
    } catch (error) {
      new Notice("Could not create an Offidia workspace: " + errorMessage(error));
    }
  }

  private async routeMarkdownWorkspace(file: TFile): Promise<void> {
    if (file.extension !== "md") return;

    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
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
  private readonly snapshotWaiters = new Map<string, (success: boolean) => void>();
  private snapshotSequence = 0;
  private readonly editorReadiness = new EditorReadiness();
  private frameGeneration = 0;
  private saveInFlight: Promise<boolean> | null = null;
  private currentPageId = "";
  private pendingPageBlockId = "";
  private ephemeralState: Record<string, unknown> = {};
  private snapshottingForSave = false;
  private readonly onWindowMessage=(event:MessageEvent<HostMessage>):void=>{
    if(!this.frame||event.source!==this.frame.contentWindow)return;
    const message=event.data;
    if(!message||message.channel!==CHANNEL||message.protocol!==PROTOCOL)return;
    switch(message.type){
      case "ready":
        this.engineVersion=stringValue(message.payload?.engineVersion,"unknown");
        this.loadIntoFrame(); break;
      case "loaded":
        this.engineVersion=stringValue(message.payload?.engineVersion,this.engineVersion);
        this.loading=false;
        this.editorReadiness.markReady(this.frameGeneration);
        if(this.initialSavePending)this.initialSavePending=false;
        this.openPendingPage();
        this.postToFrame("snapshot");
        break;
      case "preferences-changed": this.persistPreferences(message.payload?.preferences); break;
      case "changed": if(!this.loading)this.postToFrame("snapshot"); break;
      case "state": {
        const requestId = stringValue(message.payload?.requestId, "");
        if (requestId) this.resolveSnapshotWaiter(requestId, this.acceptSnapshot(message.payload));
        else this.acceptSnapshot(message.payload);
        break;
      }
      case "page-opened": this.currentPageId=stringValue(message.payload?.pageId,this.currentPageId); break;
      case "save-now": void this.save(); break;
      case "save-as": this.duplicateWorkspaceAction(this); break;
      case "error": {
        const wasLoading = this.loading;
        this.loading = false;
        if (wasLoading) this.editorReadiness.markFailed(this.frameGeneration);
        this.showError(stringValue(message.payload?.message,"The Offidia engine reported an error."));
        const requestId=stringValue(message.payload?.requestId,"");
        if(requestId)this.resolveSnapshotWaiter(requestId,false);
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
    persistPreferences: (value: unknown) => void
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
    window.addEventListener("message",this.onWindowMessage);
    this.themeObserver = new MutationObserver(() => this.syncTheme());
    this.themeObserver.observe(document.body, { attributes:true, attributeFilter:["class"] });
    this.createFrame();
  }
  async onClose():Promise<void>{
    if(this.frame)await this.saveFreshSnapshot(undefined,false);
    window.removeEventListener("message",this.onWindowMessage);
    this.themeObserver?.disconnect();this.themeObserver=null;
    this.frame?.remove();this.frame=null;this.root?.remove();this.root=null;
  }
  getViewData():string{return this.data;}
  setViewData(data:string,clear:boolean):void{
    this.data=data;this.initialSavePending=clear&&data.trim().length===0;this.createFrame();
  }
  clear():void{this.data="";this.initialSavePending=true;this.createFrame();}
  requestSnapshot():void{this.postToFrame("snapshot");}

  async save(clear?: boolean): Promise<void> {
    await this.saveFreshSnapshot(clear);
  }

  async saveAndConfirmSnapshot(): Promise<boolean> {
    return this.saveFreshSnapshot();
  }

  private saveFreshSnapshot(clear?: boolean, reportFailure = true): Promise<boolean> {
    if (this.saveInFlight) return this.saveInFlight;
    const operation = this.performFreshSnapshotSave(clear, reportFailure);
    this.saveInFlight = operation;
    void operation.then(
      () => { if (this.saveInFlight === operation) this.saveInFlight = null; },
      () => { if (this.saveInFlight === operation) this.saveInFlight = null; }
    );
    return operation;
  }

  private async performFreshSnapshotSave(clear: boolean | undefined, reportFailure: boolean): Promise<boolean> {
    this.snapshottingForSave = true;
    let captured = false;
    try {
      captured = await this.captureSnapshot();
    } finally {
      this.snapshottingForSave = false;
    }
    if (!captured) {
      // Keep the last confirmed vault contents untouched without covering the editor.
      if (reportFailure) {
        new Notice("Offidia could not confirm the latest editor snapshot. The vault file was left unchanged to avoid overwriting it with stale content.", 10000);
      }
      return false;
    }
    await super.save(clear);
    return true;
  }

  private async captureSnapshot(timeoutMs = 2500): Promise<boolean> {
    const frame = this.frame;
    const generation = this.frameGeneration;
    if (!frame?.contentWindow) return false;

    // TextFileView can reuse a view instance for another file. Wait until this
    // exact iframe has hydrated the document before asking it for a snapshot.
    const ready = await this.editorReadiness.wait(generation, 8000);
    if (!ready
      || generation !== this.frameGeneration
      || frame !== this.frame
      || !frame.contentWindow
      || this.loading) return false;

    const requestId = "snapshot-" + (++this.snapshotSequence);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (success: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.snapshotWaiters.delete(requestId);
        resolve(success);
      };
      const timer = window.setTimeout(() => finish(false), timeoutMs);
      this.snapshotWaiters.set(requestId, finish);
      this.postToFrame("snapshot", { requestId });
    });
  }

  private resolveSnapshotWaiter(requestId: string, success: boolean): void {
    this.snapshotWaiters.get(requestId)?.(success);
  }
  toggleMode():void{this.postToFrame("toggle-mode");}
  createSubpage():void{this.postToFrame("create-subpage");}
  createTopLevelPage():void{this.postToFrame("create-root-page");}
  private createFrame():void{
    if(!this.root)return;
    this.frameGeneration=this.editorReadiness.begin();
    this.loading=true;
    for(const finish of [...this.snapshotWaiters.values()])finish(false);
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
  private acceptSnapshot(payload:Record<string,unknown>|undefined):boolean{
    if(!payload||this.loading)return false;
    if(payload.encrypted===true){
      this.showError("Offidia encryption is not yet integrated with Obsidian storage. Saving is paused to prevent plaintext from replacing an encrypted workspace.");return false;
    }
    try{
      const document=payload.document;
      if(!document||typeof document!=="object"||!Array.isArray((document as WorkspacePayload["document"]).pages))throw new Error("The Offidia engine returned an invalid document snapshot.");
      const plugins=normalizePluginPayload(payload.plugins);
      const engineVersion=stringValue(payload.engineVersion,this.engineVersion);
      this.currentPageId=stringValue(payload.pageId,stringValue((document as WorkspacePayload["document"]).home,""));
      this.persistPreferences(payload.preferences);
      const next = this.file?.extension === "md"
        ? serializeMarkdownWorkspace(document as WorkspacePayload["document"], plugins, engineVersion)
        : serializeWorkspace(document as WorkspacePayload["document"], plugins, engineVersion);
      if(next!==this.data){this.data=next;if(!this.snapshottingForSave)this.requestSave();}
      this.clearError();
      return true;
    }catch(error){this.showError(errorMessage(error));return false;}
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
