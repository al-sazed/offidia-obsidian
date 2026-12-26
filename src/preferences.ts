const SAFE_EXACT_KEYS = new Set([
  "offidia:theme",
  "offidia:lang",
  "offidia:region",
  "offidia:week-start",
  "offidia:side-hidden",
  "offidia:side-w",
  "offidia:side-secs",
  "offidia:side-fold",
  "offidia:fonts",
  "offidia:status-bar",
  "offidia:dir-controls",
  "offidia:right-side"
]);

const SAFE_PREFIXES = [
  "offidia:expanded:",
  "offidia:recent:",
  "offidia:fav-open:",
  "offidia:me:",
  "offidia:mode:"
];

const MAX_PREFERENCE_ENTRIES = 512;
const MAX_PREFERENCE_VALUE_LENGTH = 32_768;
const MAX_PREFERENCE_TOTAL_LENGTH = 128 * 1024;

export function isPersistableOffidiaPreferenceKey(key: string): boolean {
  return SAFE_EXACT_KEYS.has(key) || SAFE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function normalizeOffidiaPreferences(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};

  const result: Record<string, string> = {};
  let totalLength = 0;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));

  for (const [key, raw] of entries) {
    if (!isPersistableOffidiaPreferenceKey(key) || typeof raw !== "string") continue;
    if (raw.length > MAX_PREFERENCE_VALUE_LENGTH) continue;
    const nextLength = key.length + raw.length;
    if (Object.keys(result).length >= MAX_PREFERENCE_ENTRIES) break;
    if (totalLength + nextLength > MAX_PREFERENCE_TOTAL_LENGTH) break;
    result[key] = raw;
    totalLength += nextLength;
  }

  return result;
}
