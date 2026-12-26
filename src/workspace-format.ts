export const WORKSPACE_FORMAT = "offidia/obsidian";
export const WORKSPACE_VERSION = 1;

export interface OffidiaDocument {
  format: string;
  version?: number;
  docId?: string;
  title?: string;
  pages: unknown[];
  assets?: Record<string, string>;
  [key: string]: unknown;
}

export interface OffidiaPluginBlock {
  text: string;
  off: boolean;
}

export interface WorkspacePayload {
  document: OffidiaDocument;
  plugins: OffidiaPluginBlock[];
  engineVersion?: string;
}

export interface ParsedWorkspace extends WorkspacePayload {
  migrated: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOffidiaDocument(value: unknown): value is OffidiaDocument {
  return isRecord(value)
    && value.format === "offidia/notes"
    && Array.isArray(value.pages);
}

function assertUnlockedDocument(value: unknown): asserts value is OffidiaDocument {
  if (isRecord(value) && value.format === "offidia/encrypted") {
    throw new Error(
      "This workspace is password-encrypted. Encrypted Offidia workspaces are not supported by this plugin build yet. The original file has not been modified."
    );
  }

  if (!isOffidiaDocument(value)) {
    throw new Error("The file does not contain a supported Offidia notes document.");
  }
}

function normalizePluginBlocks(value: unknown): OffidiaPluginBlock[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw new Error("The Offidia plugin-block data is malformed. The file has not been changed.");
  }

  return value.map((entry, index) => {
    if (!isRecord(entry) || typeof entry.text !== "string") {
      throw new Error("Invalid Offidia plugin block at index " + index + ".");
    }
    return { text: entry.text, off: entry.off === true };
  });
}

function decodeAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * Imports the document payload from a standalone Offidia HTML file.
 * The app shell is deliberately discarded; the plugin supplies its own pinned engine.
 */
function parseStandaloneHtml(source: string): ParsedWorkspace {
  const docPattern = /<script\b(?=[^>]*\bid=["']offidia-doc["'])(?=[^>]*\btype=["']application\/offidia\+json["'])[^>]*>([\s\S]*?)<\/script>/i;
  const docMatch = docPattern.exec(source);
  if (!docMatch) {
    throw new Error("This HTML file does not contain an Offidia document block.");
  }

  let document: unknown;
  try {
    document = JSON.parse(docMatch[1].trim());
  } catch {
    throw new Error("The Offidia document block is not valid JSON. The file has not been changed.");
  }

  assertUnlockedDocument(document);

  const assets: Record<string, string> = {};
  const assetPattern = /<script\b(?=[^>]*\btype=["']application\/offidia\+asset["'])(?=[^>]*\bdata-key=["']([^"']+)["'])[^>]*>([\s\S]*?)<\/script>/gi;
  let assetMatch: RegExpExecArray | null;
  while ((assetMatch = assetPattern.exec(source)) !== null) {
    const key = decodeAttribute(assetMatch[1]);
    const value = assetMatch[2].trim();
    if (key && value) assets[key] = value;
  }

  if (Object.keys(assets).length > 0) {
    document.assets = { ...assets, ...(document.assets ?? {}) };
  }

  const plugins: OffidiaPluginBlock[] = [];
  const pluginPattern = /<script\b(?=[^>]*\btype=["']application\/offidia\+plugin["'])([^>]*)>([\s\S]*?)<\/script>/gi;
  let pluginMatch: RegExpExecArray | null;
  while ((pluginMatch = pluginPattern.exec(source)) !== null) {
    const text = pluginMatch[2].trim();
    if (text) {
      plugins.push({
        text,
        off: /\bdata-off(?=\s|=|$)/i.test(pluginMatch[1])
      });
    }
  }

  return { document, plugins, migrated: true };
}

export function createBlankDocument(title: string, stableId: string): OffidiaDocument {
  const now = new Date().toISOString();
  const safeTitle = title.trim() || "Untitled";
  const suffix = stableId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "workspace";

  return {
    format: "offidia/notes",
    version: 1,
    docId: "obsidian-" + suffix,
    title: safeTitle,
    icon: "📒",
    home: "p-home",
    modified: now,
    pages: [
      {
        id: "p-home",
        title: safeTitle,
        icon: "",
        parent: null,
        created: now,
        blocks: [{ id: "b-home", type: "p", html: "" }]
      }
    ],
    assets: {}
  };
}


function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function obsidianBlockIdForPage(pageId: string): string {
  if (/^[A-Za-z0-9-]{1,56}$/.test(pageId)) return "offidia-" + pageId;

  // Obsidian block IDs are restricted to Latin letters, digits and dashes.
  // Hash unusual/long imported IDs rather than stripping characters and risking collisions.
  let hash = 14695981039346656037n;
  for (const byte of new TextEncoder().encode(pageId)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1099511628211n);
  }
  return "offidia-" + hash.toString(36);
}

function markdownPageIndex(document: OffidiaDocument): string {
  const pages = document.pages.filter(isRecord);
  if (pages.length === 0) return "- No pages";

  const byId = new Map<string, Record<string, unknown>>();
  for (const page of pages) {
    if (typeof page.id === "string") byId.set(page.id, page);
  }

  return pages.map((page) => {
    const id = typeof page.id === "string" ? page.id : "";
    const title = typeof page.title === "string" && page.title.trim()
      ? page.title.trim()
      : "Untitled page";
    let depth = 0;
    let parent = typeof page.parent === "string" ? page.parent : "";
    const seen = new Set<string>(id ? [id] : []);
    while (parent && byId.has(parent) && !seen.has(parent) && depth < 8) {
      seen.add(parent);
      const parentPage = byId.get(parent);
      parent = typeof parentPage?.parent === "string" ? parentPage.parent : "";
      depth++;
    }
    const safeTitle = title.replace(/[\r\n]+/g, " ").replace(/([\\*_{}\[\]()#+.!|>])/g, "\\$1");
    const indent = new Array(depth + 1).join("  ");
    return indent + "- " + safeTitle + " ^" + obsidianBlockIdForPage(id);
  }).join("\n");
}

export function serializeMarkdownWorkspace(
  document: OffidiaDocument,
  plugins: OffidiaPluginBlock[],
  engineVersion?: string,
  readable = ""
): string {
  assertUnlockedDocument(document);
  const payload = serializeWorkspace(document, plugins, engineVersion);
  const encoded = encodeBase64Utf8(payload);
  return [
    "---",
    "offidia-workspace: true",
    "offidia-format: 1",
    "tags:",
    "  - offidia",
    "---",
    "",
    "> This is an Offidia workspace. Edit it with the Offidia plugin: the text below is regenerated on every save.",
    "",
    "## Pages",
    "",
    markdownPageIndex(document),
    "",
    ...(readable ? [readable, ""] : []),
    "<!-- OFFIDIA-WORKSPACE-DATA:V1",
    encoded,
    "-->",
    ""
  ].join("\n");
}

function parseMarkdownWorkspace(source: string, title: string, stableId: string): ParsedWorkspace {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (!frontmatter || !/^offidia-workspace:\s*(?:true|1|yes)\s*$/im.test(frontmatter[1])) {
    throw new Error("This Markdown file is not marked as an Offidia workspace.");
  }

  // The data block is always last. Note text above it may mention the marker.
  const markers = [...source.matchAll(/<!--\s*OFFIDIA-WORKSPACE-DATA:V1/gi)];
  const start = markers.length ? markers[markers.length - 1].index : source.length;
  const match = /<!--\s*OFFIDIA-WORKSPACE-DATA:V1\s*([\s\S]*?)\s*-->/i.exec(source.slice(start));
  if (!match) {
    throw new Error("The Offidia workspace payload is missing. The original file has not been modified.");
  }

  let decoded: string;
  try {
    decoded = decodeBase64Utf8(match[1]);
  } catch {
    throw new Error("The Offidia Markdown payload is not valid Base64 UTF-8. The original file has not been modified.");
  }
  return parseWorkspace(decoded, title, stableId);
}

export function parseWorkspace(source: string, title: string, stableId: string): ParsedWorkspace {
  // Some external Markdown editors save UTF-8 with a leading BOM.
  const withoutBom = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
  const trimmed = withoutBom.trim();

  if (!trimmed.startsWith("{") && /<!--\s*OFFIDIA-WORKSPACE-DATA:V1\b/i.test(trimmed)) {
    return parseMarkdownWorkspace(trimmed, title, stableId);
  }

  if (!trimmed) {
    return {
      document: createBlankDocument(title, stableId),
      plugins: [],
      migrated: false
    };
  }

  if (/^\s*</.test(trimmed) && /id=["']offidia-doc["']/.test(trimmed)) {
    return parseStandaloneHtml(trimmed);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new Error("This .offidia file is not valid JSON or a supported Offidia HTML workspace. It has not been modified.");
  }

  if (!isRecord(raw)) {
    throw new Error("The .offidia file must contain a JSON object.");
  }

  if (raw.format === WORKSPACE_FORMAT) {
    if (raw.version !== WORKSPACE_VERSION) {
      throw new Error("Unsupported Offidia workspace container version: " + String(raw.version));
    }
    assertUnlockedDocument(raw.document);
    return {
      document: raw.document,
      plugins: normalizePluginBlocks(raw.plugins),
      engineVersion: typeof raw.engineVersion === "string" ? raw.engineVersion : undefined,
      migrated: false
    };
  }

  if (raw.format === "offidia/encrypted") {
    assertUnlockedDocument(raw);
  }

  if (isOffidiaDocument(raw)) {
    return {
      document: raw,
      plugins: [],
      migrated: true
    };
  }

  throw new Error("Unrecognized .offidia file format. The original file has not been modified.");
}

export function serializeWorkspace(
  document: OffidiaDocument,
  plugins: OffidiaPluginBlock[],
  engineVersion?: string
): string {
  assertUnlockedDocument(document);

  const output = {
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    engineVersion: engineVersion ?? "unknown",
    document,
    plugins
  };

  return JSON.stringify(output, null, 2) + "\n";
}
