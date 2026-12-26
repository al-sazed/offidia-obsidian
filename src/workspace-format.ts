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
        off: /\bdata-off(?:\s|=|>)/i.test(pluginMatch[1])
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

export function parseWorkspace(source: string, title: string, stableId: string): ParsedWorkspace {
  const trimmed = source.trim();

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
