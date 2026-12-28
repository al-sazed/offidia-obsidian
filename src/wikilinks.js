// Obsidian [[wikilinks]] and ![[embeds]] inside Offidia. Links stay as plain text in the document,
// so they export to the page files unchanged and Obsidian's backlinks and graph see them.
let ogNotes = [], ogLinks = [];
const ogEmbeds = new Map();
const OG_LINK = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const ogTarget = inner => inner.split("|")[0].trim();
const ogPost = (type, payload) => window.ogPost && window.ogPost(type, payload);

// Called by Offidia's own [[ and ![[ menu.
function ogVaultItems(q, ctx) {
  if (ctx.block || (ctx.trig !== "[[" && ctx.trig !== "![[") || /[#^\]]/.test(q)) return [];
  const query = q.trim().toLowerCase();
  const score = note => { const name = note.name.toLowerCase(); return !query ? 0 : name === query ? 3 : name.startsWith(query) ? 2 : (note.folder + "/" + name).toLowerCase().includes(query) ? 1 : -1; };
  const found = ogNotes.map(note => [note, score(note)]).filter(entry => entry[1] >= 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(entry => entry[0]);
  const items = found.map(note => ({ vault: true, exact: note.name.toLowerCase() === query, label: note.name, icon: note.image ? "image" : "file-text", hint: note.folder || null, action: () => ogPickVault(ctx, note.link) }));
  return items.length ? [{ section: "Obsidian vault" }, ...items] : [];
}
// An exact note name goes first, so Enter picks it.
function ogMergeItems(own, q, ctx) {
  const vault = ogVaultItems(q, ctx);
  return vault.some(item => item.exact) ? [...vault, ...own] : [...own, ...vault];
}
function ogPickVault(ctx, link) {
  const el = ctx.el;
  if (!editTargetOk(ctx.id) || !document.contains(el)) return;
  const end = Math.max(caretOffset(el), ctx.start + ctx.len);
  domEdit(el, () => {
    const range = rangeOf(el, ctx.start, end);
    range.deleteContents();
    const space = document.createTextNode(" ");
    range.insertNode(space);
    range.insertNode(document.createTextNode((ctx.embed ? "![[" : "[[") + link + "]]"));
    const caret = document.createRange();
    caret.setStart(space, 1);
    caret.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(caret);
  });
}

// Finds links in one text element and returns a DOM range for each.
function ogFind(element) {
  const nodes = [], walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest("code")) { text += "\n"; continue; }
    nodes.push([text.length, node]);
    text += node.data;
  }
  const point = offset => { let hit = nodes[0]; for (const entry of nodes) if (entry[0] < offset) hit = entry; return [hit[1], Math.min(offset - hit[0], hit[1].length)]; };
  return [...text.matchAll(OG_LINK)].map(match => {
    const range = document.createRange();
    range.setStart(...point(match.index + 1)); range.setStart(range.startContainer, range.startOffset - 1);
    range.setEnd(...point(match.index + match[0].length));
    return { range, embed: match[1] === "!", target: ogTarget(match[2]) };
  });
}

function ogCard(target) {
  const card = document.createElement("div");
  card.className = "og-embed";
  card.contentEditable = "false";
  card.dataset.target = target;
  const title = card.appendChild(document.createElement("a"));
  title.className = "og-embed-title";
  title.dataset.href = target;
  title.textContent = target;
  card.appendChild(document.createElement("div")).className = "og-embed-body";
  return card;
}
function ogFill(card) {
  const data = ogEmbeds.get(card.dataset.target), body = card.lastElementChild;
  if (data === undefined) { ogEmbeds.set(card.dataset.target, null); ogPost("wiki-embed", { target: card.dataset.target }); }
  const key = data ? "ready" : "loading";
  if (card.dataset.state === key) return;
  card.dataset.state = key;
  if (!data) { body.textContent = "Loading…"; return; }
  if (data.missing) { body.textContent = "This note doesn’t exist yet. Click its name to create it."; return; }
  if (data.image) { const image = document.createElement("img"); image.src = data.image; image.alt = card.dataset.target; body.replaceChildren(image); return; }
  body.innerHTML = data.html;
}

function ogScan() {
  if (!window.CSS?.highlights) return;
  ogLinks = [];
  const wanted = new Map();
  for (const element of document.querySelectorAll(".page .txt")) {
    const block = element.closest(".blk");
    if (block?.dataset.type === "code" || !element.textContent.includes("[[")) continue;
    for (const link of ogFind(element)) {
      ogLinks.push(link);
      if (link.embed && block) wanted.set(block, (wanted.get(block) || new Set()).add(link.target));
    }
  }
  CSS.highlights.set("og-wiki", new Highlight(...ogLinks.map(link => link.range)));
  for (const card of document.querySelectorAll(".page .og-embed")) {
    const targets = wanted.get(card.parentElement);
    if (!targets || !targets.has(card.dataset.target)) card.remove();
  }
  for (const [block, targets] of wanted) for (const target of targets) {
    let card = [...block.children].find(child => child.classList.contains("og-embed") && child.dataset.target === target);
    if (!card) card = block.appendChild(ogCard(target));
    ogFill(card);
  }
}
let ogQueued = false;
function ogLater() { if (!ogQueued) { ogQueued = true; requestAnimationFrame(() => { ogQueued = false; ogScan(); }); } }

function ogSetNotes(notes) { ogNotes = Array.isArray(notes) ? notes : []; }
function ogRefreshEmbeds() { ogEmbeds.clear(); for (const card of document.querySelectorAll(".og-embed")) card.dataset.state = ""; ogLater(); }
function ogEmbedResult(data) { ogEmbeds.set(data.target, data); for (const card of document.querySelectorAll(".og-embed")) if (card.dataset.target === data.target) card.dataset.state = ""; ogLater(); }

// A linked note was renamed in Obsidian: update the links held by this open workspace.
function ogRenameLinks(names, to) {
  const pattern = new RegExp("(!?\\[\\[)(?:" + names.flatMap(name => [name, name.replace(/&/g, "&amp;")]).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?=\\]\\]|\\||#)", "g");
  let changed = false;
  const walk = value => {
    if (typeof value === "string") { const next = value.replace(pattern, (_all, open) => open + to); if (next !== value) changed = true; return next; }
    if (value && typeof value === "object") for (const key of Object.keys(value)) value[key] = walk(value[key]);
    return value;
  };
  const probe = JSON.parse(JSON.stringify(S.doc.pages));
  walk(probe);
  if (changed) commit(() => { walk(S.doc.pages); });
}

function ogLinkAt(x, y) {
  return ogLinks.find(link => [...link.range.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom));
}
window.addEventListener("mousedown", event => {
  if (event.button === 0 && event.target instanceof Element && event.target.closest(".page .txt") && ogLinkAt(event.clientX, event.clientY)) event.preventDefault();
}, true);
window.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const anchor = event.target.closest(".og-embed a");
  if (anchor) {
    event.preventDefault(); event.stopPropagation();
    const href = anchor.dataset.href || anchor.getAttribute("href") || "";
    ogPost(/^https?:/i.test(href) ? "open-url" : "wiki-open", { target: href, newLeaf: event.ctrlKey || event.metaKey });
    return;
  }
  const link = event.target.closest(".page .txt") && ogLinkAt(event.clientX, event.clientY);
  if (!link) return;
  event.preventDefault(); event.stopPropagation();
  ogPost("wiki-open", { target: link.target, newLeaf: event.ctrlKey || event.metaKey });
}, true);
window.addEventListener("mousemove", event => {
  document.body.style.cursor = event.target instanceof Element && event.target.closest(".page .txt") && ogLinkAt(event.clientX, event.clientY) ? "pointer" : "";
}, { passive: true });
new MutationObserver(ogLater).observe(document.body, { childList: true, subtree: true, characterData: true });

