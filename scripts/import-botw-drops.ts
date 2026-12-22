/**
 * Dev-only importer for MrCheeze/botw-tools raw drop tables.
 *
 * It never ships in `dist/`, needs no keys and performs no network access: download
 * `amiibo.txt` or `all_drops.txt` from https://github.com/MrCheeze/botw-tools yourself,
 * then run this script to turn it into a normalized JSON fragment containing exact
 * drop percentages. Only after you have checked the fragment should its `drops`
 * (with `rate`) be merged into `src/data/rewards_zh.json` with `verified: true`.
 *
 * Usage (esbuild bundle + node, same pattern as the self-tests):
 *   npx esbuild scripts/import-botw-drops.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/import-botw-drops.mjs
 *   node node_modules/.cache/import-botw-drops.mjs ./amiibo.txt --out=./botw-amiibo-drops.json
 *   node node_modules/.cache/import-botw-drops.mjs ./all_drops.txt --out=./botw-all-drops.json --table=Honeyvore_Bear
 *
 * Options:
 *   --out=<file>      write JSON to file (default: stdout)
 *   --table=<name>    only keep entries whose table id or name contains this value
 *   --pretty          pretty-print JSON (default true)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ParsedDrop {
  nameEn: string;
  nameZh: string;
  quantity?: number;
  note?: string;
  /** Exact percentage from the decompiled table (0..100). */
  rate: number;
  rarity: 'common' | 'rare' | 'epic';
}

export interface ParsedSection {
  label: string;
  count: string;
  drops: ParsedDrop[];
  expectedRupees?: number;
}

export interface ParsedEntry {
  kind: 'amiibo' | 'all_drops';
  name: string;
  table: string | null;
  sections: ParsedSection[];
}

export interface DropsFragment {
  format: 'botw-drops/v1';
  source: string;
  sourceUrl: string;
  generatedAt: string;
  note: string;
  entries: ParsedEntry[];
}

const HEADING_RE = /^-{3,}\s*(.+?)\s*-{3,}$/;
const SECTION_RE = /^([A-Za-z][A-Za-z0-9()/_-]*)\s+-\s+x(\d+(?:-\d+)?)\s*$/;
const DROP_RE = /^\s*(\d+(?:\.\d+)?)%\s*-\s*(.+?)\s*$/;
const RUPEES_RE = /^Expected rupees\s*-\s*([\d.]+)\s*$/i;
const NOTE_RE = /^(.*?)\s*\(([^()]*)\)\s*$/;
const QTY_RE = /^(.*?)\s+x(\d+)$/;

function rarityForSection(label: string): ParsedDrop['rarity'] {
  const lower = label.toLowerCase();
  if (lower.startsWith('greathit')) return 'epic';
  if (lower.startsWith('bighit')) return 'rare';
  return 'common';
}

function parseHeading(raw: string): { name: string; table: string | null } {
  const text = raw.trim();
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(text);
  if (m && /^Item_Amiibo_DropTable_|^[A-Za-z0-9_]+$/.test(m[2])) {
    return { name: m[1].trim(), table: m[2].trim() };
  }
  return { name: text, table: null };
}

function parseDropLine(rateText: string, rest: string, sectionLabel: string): ParsedDrop | null {
  const rate = Number(rateText);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return null;
  let namePart = rest.trim();
  let note: string | undefined;
  const noteMatch = NOTE_RE.exec(namePart);
  if (noteMatch) {
    namePart = noteMatch[1].trim();
    note = noteMatch[2].trim();
  }
  let quantity: number | undefined;
  const qtyMatch = QTY_RE.exec(namePart);
  if (qtyMatch) {
    namePart = qtyMatch[1].trim();
    quantity = Number(qtyMatch[2]);
  }
  if (!namePart) return null;
  return {
    nameEn: namePart,
    nameZh: '',
    ...(quantity !== undefined ? { quantity } : {}),
    ...(note ? { note } : {}),
    rate,
    rarity: rarityForSection(sectionLabel),
  };
}

/** Parses botw-tools `amiibo.txt` or `all_drops.txt` text into structured entries. */
export function parseBotwDropsText(text: string, kind: ParsedEntry['kind']): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let entry: ParsedEntry | null = null;
  let section: ParsedSection | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const heading = HEADING_RE.exec(line.trim());
    if (heading) {
      const { name, table } = parseHeading(heading[1]);
      entry = { kind, name, table, sections: [] };
      entries.push(entry);
      section = null;
      continue;
    }
    if (!entry) continue;
    const sectionMatch = SECTION_RE.exec(line.trim());
    if (sectionMatch) {
      section = { label: sectionMatch[1], count: `x${sectionMatch[2]}`, drops: [] };
      entry.sections.push(section);
      continue;
    }
    if (!section) continue;
    const rupees = RUPEES_RE.exec(line.trim());
    if (rupees) {
      section.expectedRupees = Number(rupees[1]);
      continue;
    }
    const dropMatch = DROP_RE.exec(line);
    if (dropMatch) {
      const drop = parseDropLine(dropMatch[1], dropMatch[2], section.label);
      if (drop) section.drops.push(drop);
    }
  }
  // Drop empty entries (e.g. unused tables with no parsed sections).
  return entries.filter((e) => e.sections.some((s) => s.drops.length > 0));
}

export function buildFragment(filePath: string, kind: ParsedEntry['kind'], entries: ParsedEntry[]): DropsFragment {
  return {
    format: 'botw-drops/v1',
    source: `MrCheeze/botw-tools/${path.basename(filePath)}`,
    sourceUrl: 'https://github.com/MrCheeze/botw-tools',
    generatedAt: new Date().toISOString(),
    note: 'Exact percentages parsed from local botw-tools text. Review before merging into rewards_zh.json with verified: true.',
    entries,
  };
}

/** Maps a parsed section to RewardDrop-like objects (ready to paste under `drops` + `verified: true`). */
export function sectionToRewardDrops(section: ParsedSection): Array<{
  id: string;
  nameZh: string;
  rarity: ParsedDrop['rarity'];
  rate: number;
  source: string;
}> {
  return section.drops.map((drop, index) => ({
    id: `${section.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${index + 1}`,
    nameZh: drop.nameZh || drop.nameEn,
    rarity: drop.rarity,
    rate: drop.rate,
    source: `MrCheeze/botw-tools (${section.label})`,
  }));
}

function parseArgs(argv: string[]): { file: string | null; out: string | null; table: string | null } {
  let file: string | null = null;
  let out: string | null = null;
  let table: string | null = null;
  for (const arg of argv) {
    if (arg.startsWith('--out=')) out = arg.slice('--out='.length);
    else if (arg.startsWith('--table=')) table = arg.slice('--table='.length);
    else if (arg === '--pretty' || arg === '--no-pretty') continue;
    else if (!arg.startsWith('--') && !file) file = arg;
  }
  return { file, out, table };
}

function main(): void {
  const { file, out, table } = parseArgs(process.argv.slice(2));
  if (!file) {
    console.error(
      'Usage: import-botw-drops <amiibo.txt|all_drops.txt> [--out=file.json] [--table=Item_Amiibo_DropTable_008]\n' +
        'Download the text from https://github.com/MrCheeze/botw-tools first (this script does not fetch anything).',
    );
    process.exit(1);
  }
  const resolved = path.resolve(file);
  const text = fs.readFileSync(resolved, 'utf8');
  const kind: ParsedEntry['kind'] = /all_drops/i.test(path.basename(resolved)) ? 'all_drops' : 'amiibo';
  let entries = parseBotwDropsText(text, kind);
  if (table) {
    const needle = table.toLowerCase();
    entries = entries.filter((e) => (e.table ?? '').toLowerCase().includes(needle) || e.name.toLowerCase().includes(needle));
  }
  const fragment = buildFragment(resolved, kind, entries);
  const json = JSON.stringify(fragment, null, 2);
  if (out) {
    fs.writeFileSync(path.resolve(out), `${json}\n`, 'utf8');
    const drops = entries.reduce((n, e) => n + e.sections.reduce((m, s) => m + s.drops.length, 0), 0);
    console.log(`Wrote ${entries.length} entries / ${drops} drops -> ${path.resolve(out)}`);
  } else {
    console.log(json);
  }
}

const invokedDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (invokedDirectly) main();
