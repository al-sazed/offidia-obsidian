// The Obsidian side of wikilinks: the note list, embed contents and link updates on rename.
import { MarkdownRenderer, TFile, type App, type Component } from "obsidian";
import { parseWorkspace, serializeMarkdownWorkspace } from "./workspace-format";

const IMAGE = /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
export interface NoteRef { name: string; folder: string; link: string; image: boolean; }

export function noteIndex(app: App, sourcePath: string): NoteRef[] {
  const recent = app.workspace.getLastOpenFiles();
  const rank = (file: TFile): number => { const at = recent.indexOf(file.path); return at < 0 ? recent.length : at; };
  return app.vault.getFiles()
    .filter(file => file.path !== sourcePath && (file.extension === "md" || IMAGE.test(file.extension)) && !app.metadataCache.getFileCache(file)?.frontmatter?.["offidia-workspace"])
    .sort((a, b) => rank(a) - rank(b) || b.stat.mtime - a.stat.mtime)
    .slice(0, 3000)
    .map(file => ({
      name: file.extension === "md" ? file.basename : file.name,
      folder: file.parent && file.parent.path !== "/" ? file.parent.path : "",
      link: app.metadataCache.fileToLinktext(file, sourcePath),
      image: IMAGE.test(file.extension)
    }));
}

export function resolveNote(app: App, target: string, sourcePath: string): TFile | null {
  return app.metadataCache.getFirstLinkpathDest(target.split("#")[0], sourcePath);
}

export async function renderEmbed(app: App, component: Component, sourcePath: string, target: string): Promise<Record<string, unknown>> {
  const file = resolveNote(app, target, sourcePath);
  if (!file) return { target, missing: true };
  if (IMAGE.test(file.extension)) {
    const bytes = new Uint8Array(await app.vault.readBinary(file));
    if (bytes.length > 8_000_000) return { target, html: "<p>This image is too large to preview.</p>" };
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const type = file.extension.toLowerCase().replace("jpg", "jpeg").replace("svg", "svg+xml");
    return { target, image: "data:image/" + type + ";base64," + btoa(binary) };
  }
  let text = (await app.vault.cachedRead(file)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").replace(/^%%[^\n]*%%\r?\n/m, "");
  const heading = target.split("#")[1]?.trim().toLowerCase();
  if (heading) { // only the section under that heading
    const lines = text.split("\n");
    const start = lines.findIndex(line => /^#{1,6} /.test(line) && line.replace(/^#+ /, "").trim().toLowerCase() === heading);
    if (start >= 0) {
      const depth = lines[start].indexOf(" ");
      const end = lines.findIndex((line, i) => i > start && /^#{1,6} /.test(line) && line.indexOf(" ") <= depth);
      text = lines.slice(start, end < 0 ? undefined : end).join("\n");
    }
  }
  const holder = createDiv();
  await MarkdownRenderer.render(app, text.slice(0, 20_000), holder, file.path, component);
  // The editor frame is sandboxed; drop anything active all the same.
  holder.querySelectorAll("script,iframe,object,embed,button,style").forEach(node => node.remove());
  holder.querySelectorAll("*").forEach(node => Array.from(node.attributes).forEach(attribute => { if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name); }));
  return { target, html: holder.innerHTML };
}

export function replaceLinks<T>(value: T, names: string[], to: string): T {
  const escaped = names.flatMap(name => [name, name.replace(/&/g, "&amp;")]).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp("(!?\\[\\[)(?:" + escaped.join("|") + ")(?=\\]\\]|\\||#)", "g");
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return item.replace(pattern, (_all: string, open: string) => open + to);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    return item;
  };
  return walk(value) as T;
}

// Rewrites the links inside a workspace file that is not open.
export async function renameInWorkspaceFile(app: App, file: TFile, names: string[], to: string): Promise<void> {
  const content = await app.vault.read(file);
  const parsed = parseWorkspace(content, file.basename, file.path);
  const pages = replaceLinks(parsed.document.pages, names, to);
  if (JSON.stringify(pages) === JSON.stringify(parsed.document.pages)) return;
  await app.vault.modify(file, serializeMarkdownWorkspace({ ...parsed.document, pages }, parsed.plugins, parsed.engineVersion));
}

