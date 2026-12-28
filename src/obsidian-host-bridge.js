(() => {
  "use strict";
  const CHANNEL="offidia-obsidian",PROTOCOL=1;
  let hydrating=false,changeTimer=0,hostConnected=false,pluginVersion="unknown",hostSaveState="connecting",hostSaveError="";
  const post=(type,payload={})=>window.parent.postMessage({channel:CHANNEL,protocol:PROTOCOL,type,payload},"*");
  const safePreferenceKeys = new Set([
    "offidia:theme","offidia:lang","offidia:region","offidia:week-start",
    "offidia:side-hidden","offidia:side-w","offidia:side-secs","offidia:side-fold",
    "offidia:fonts","offidia:status-bar","offidia:dir-controls","offidia:right-side"
  ]);
  const safePreferencePrefixes = ["offidia:expanded:","offidia:recent:","offidia:fav-open:","offidia:me:","offidia:mode:"];
  const safePreferenceKey = key => safePreferenceKeys.has(key) || safePreferencePrefixes.some(prefix => key.startsWith(prefix));
  const safePreferences = () => {
    const result = {};
    for (let index=0; index<localStorage.length; index++) {
      const key=localStorage.key(index), value=key==null?null:localStorage.getItem(key);
      if(key && safePreferenceKey(key) && typeof value==="string") result[key]=value;
    }
    return result;
  };
  let restoringPreferences=false, preferenceTimer=0;
  const schedulePreferenceSave=()=>{
    if(restoringPreferences)return;
    window.clearTimeout(preferenceTimer);
    preferenceTimer=window.setTimeout(()=>post("preferences-changed",{preferences:safePreferences()}),180);
  };
  const originalSetItem=localStorage.setItem.bind(localStorage);
  const originalRemoveItem=localStorage.removeItem.bind(localStorage);
  const originalClear=localStorage.clear.bind(localStorage);
  localStorage.setItem=(key,value)=>{originalSetItem(key,value);schedulePreferenceSave();};
  localStorage.removeItem=(key)=>{originalRemoveItem(key);schedulePreferenceSave();};
  localStorage.clear=()=>{originalClear();schedulePreferenceSave();};
  const restorePreferences=value=>{
    if(!value||typeof value!=="object"||Array.isArray(value))return;
    restoringPreferences=true;
    try {
      for(const [key,item] of Object.entries(value)) {
        if(safePreferenceKey(key)&&typeof item==="string") originalSetItem(key,item);
      }
    } finally {restoringPreferences=false;}
  };
  const pluginBlocks=()=>PLG.list.map(plugin=>({text:typeof plugin.text==="string"?plugin.text:"",off:plugin.off===true})).filter(plugin=>plugin.text.length>0);
  // One Markdown export per live page. The host turns these into the vault file tree.
  const exportPages=()=>{
    const ctx={link:id=>pageById(id)?"offidia-page:"+encodeURIComponent(id):null,dbLink:()=>null,asset:()=>null};
    return S.doc.pages.filter(page=>!isTrashed(page.id)).map(page=>{
      let markdown=null;
      try {
        const tags=pageTags(page).map(tag=>"#"+String(tag).replace(/\s+/g,"-")).join(" ");
        const body=exportPageMd(page,ctx).replace(/^---\n[\s\S]*?\n---\n\n/,"").trim();
        markdown=tags ? body+"\n\n"+tags : body;
        markdown=markdown.replace(/\\!(?=\[\[)/g,"!"); // keep ![[embeds]] as Obsidian embeds
      } catch(error) {
        console.warn("Offidia: could not convert a page to Markdown",error);
      }
      return {id:page.id,title:page.title||"",parent:page.parent||null,markdown};
    });
  };
  const sendSnapshot=(requestId)=>post("state",{document:window.offidia.doc(),plugins:pluginBlocks(),pages:exportPages(),engineVersion:APP_VERSION,encrypted:encOn(),pageId:S.pageId,revision:S.rev,preferences:safePreferences(),...(typeof requestId==="string"&&requestId?{requestId}:{})});
  const loadWorkspace=payload=>{
    if(!payload||typeof payload!=="object"||!payload.document)throw new Error("The host did not provide a valid workspace document.");
    if(payload.document.format==="offidia/encrypted")throw new Error("Password-encrypted Offidia workspaces are not supported in this build.");
    restorePreferences(payload.preferences);
    const storedModified=payload.document.modified;
    const storedPages=new Map(payload.document.pages
      .filter(page=>page&&typeof page==="object"&&typeof page.id==="string")
      .map(page=>[page.id,page]));
    hydrating=true;
    try {
      S.doc.assets={};
      PLG.list=plgListOf(Array.isArray(payload.plugins)?payload.plugins:[]);
      if(!window.offidia.loadDoc(payload.document))throw new Error("Offidia rejected the workspace document.");
      // Offidia's public loadDoc() calls touched(), incrementing S.rev and
      // rewriting modified/updated timestamps. In the Obsidian host, loading
      // an already-persisted document is hydration, not a user edit.
      S.doc.modified=storedModified;
      for(const page of S.doc.pages) {
        const original=storedPages.get(page.id);
        if(original&&Object.prototype.hasOwnProperty.call(original,"updated"))page.updated=original.updated;
        else delete page.updated;
      }
      S.savedRev=S.rev;
      hostSaveState="saved";
      hostSaveError="";
      window.offidia.setMode("edit");
      renderStatus();
    } finally {hydrating=false;}
    post("loaded",{engineVersion:APP_VERSION});
  };
  window.offidiaObsidianHost = Object.freeze({
    requestSave: () => post("changed"),
    save: () => post("save-now"),
    saveAs: () => post("save-as"),
    status: () => ({state:hostSaveState,error:hostSaveError,connected:hostConnected,pluginVersion})
  });

  // Catch Save inside the iframe before Offidia's standalone HTML save handler
  // can open the browser file picker or download an HTML copy.
  window.addEventListener("keydown", event => {
    const modifier = event.ctrlKey || event.metaKey;
    if (!modifier || event.altKey || event.shiftKey || String(event.key).toLowerCase() !== "s") return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    post("save-now");
  }, true);
  // In an srcdoc frame a "#..." link resolves against the host's address and would unload the editor.
  window.addEventListener("click", event => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
    if (!link || event.defaultPrevented || event.button !== 0) return;
    event.preventDefault();
    location.hash = link.getAttribute("href");
  });
  let reportedPageId="";
  window.setInterval(()=>{if(hydrating||!hostConnected||S.pageId===reportedPageId)return;reportedPageId=S.pageId;post("page-opened",{pageId:reportedPageId});},250);
  // Wikilinks (wikilinks.js) talk to the host through this.
  window.ogPost=post;

  // Zoom: keys and Ctrl+wheel inside the frame never reach Obsidian, so forward them.
  window.addEventListener("keydown",event=>{
    if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
    const step=["=","+"].includes(event.key)||event.code==="NumpadAdd"?1:["-","_"].includes(event.key)||event.code==="NumpadSubtract"?-1:event.key==="0"?0:null;
    if(step===null)return;
    event.preventDefault();event.stopPropagation();
    post("zoom",{step});
  },true);
  let wheelTravel=0;
  window.addEventListener("wheel",event=>{
    if(!(event.ctrlKey||event.metaKey)||event.defaultPrevented)return;
    event.preventDefault();
    wheelTravel+=event.deltaMode===1?event.deltaY*20:event.deltaY;
    if(Math.abs(wheelTravel)<40)return;
    post("zoom",{step:wheelTravel<0?1:-1});
    wheelTravel=0;
  },{passive:false});
  let hud=null,hudTimer=0;
  const showZoom=zoom=>{
    if(!hud){hud=document.createElement("div");hud.className="og-hud";hud.setAttribute("role","status");document.body.append(hud);}
    hud.textContent=Math.round(zoom*100)+"%";
    window.clearTimeout(hudTimer);hudTimer=window.setTimeout(()=>{hud?.remove();hud=null;},900);
  };
  const createPage = async (parentId) => {
    try {
      if (S.mode !== "edit") await enterEdit();
      if (S.mode !== "edit") return;
      addPage(parentId);
    } catch (error) {
      post("error", { message: error instanceof Error ? error.message : String(error) });
    }
  };
  window.addEventListener("message",event=>{
    if(event.source!==window.parent)return;
    const message=event.data;if(!message||message.channel!==CHANNEL||message.protocol!==PROTOCOL)return;
    try{
      switch(message.type){
        case "load":loadWorkspace(message.payload);break;
        case "host-connected":
          hostConnected=true;
          pluginVersion=typeof message.payload?.pluginVersion==="string"?message.payload.pluginVersion:"unknown";
          hostSaveState=dirty()?"saving":"saved";
          hostSaveError="";
          renderStatus();
          break;
        case "snapshot":sendSnapshot(typeof message.payload?.requestId==="string"?message.payload.requestId:undefined);break;
        case "save-complete":{
          const revision=typeof message.payload?.revision==="number"?message.payload.revision:-1;
          if(Number.isFinite(revision)&&revision>=0)S.savedRev=Math.max(S.savedRev,Math.min(S.rev,revision));
          hostSaveError="";
          hostSaveState=dirty()?"saving":"saved";
          renderStatus();
          break;
        }
        case "save-failed":
          hostSaveState="error";
          hostSaveError=typeof message.payload?.message==="string"?message.payload.message:"Vault save failed";
          renderStatus();
          break;
        case "set-glass": document.documentElement.classList.toggle("og-glass",message.payload?.on===true); break;
      case "zoom-changed": showZoom(Number(message.payload?.zoom)||1); break;
      case "wiki-index": ogSetNotes(message.payload?.notes); ogRefreshEmbeds(); break;
      case "wiki-stale": ogRefreshEmbeds(); break;
      case "wiki-embed-result": ogEmbedResult(message.payload||{}); break;
      case "wiki-rename": ogRenameLinks(message.payload?.names||[],String(message.payload?.to||"")); break;
      case "open-page":{
          const pageId=typeof message.payload?.pageId==="string"?message.payload.pageId:"";
          if(!pageId||!pageById(pageId)){post("error",{message:"The linked Offidia page no longer exists."});break;}
          go(pageId);
          post("page-opened",{pageId:S.pageId});
          break;
        }
        case "create-subpage":void createPage(S.pageId);break;
        case "create-root-page":void createPage(null);break;
        case "toggle-mode":{const mode=window.offidia.status().mode==="edit"?"view":"edit";window.offidia.setMode(mode);post("mode",{mode});break;}
        case "set-mode":if(message.payload?.mode==="edit"||message.payload?.mode==="view"){window.offidia.setMode(message.payload.mode);post("mode",{mode:message.payload.mode});}break;
        case "set-theme":if(message.payload?.theme==="dark"||message.payload?.theme==="light")setTheme(message.payload.theme);break;
      }
    }catch(error){post("error",{message:error instanceof Error?error.message:String(error),requestId:typeof message.payload?.requestId==="string"?message.payload.requestId:undefined});}
  });
  changeHooks.push(()=>{if(hydrating)return;hostSaveState="saving";hostSaveError="";renderStatus();window.clearTimeout(changeTimer);changeTimer=window.setTimeout(()=>post("changed"),250);});
  renderStatus();
  post("ready",{engineVersion:APP_VERSION,protocol:PROTOCOL});
})();
