#!/usr/bin/env node
/**
 * Dev-only coverage reporter for Chinese names (not bundled into dist).
 *
 *   node scripts/zh-coverage.mjs
 *
 * Fetches https://amiiboapi.org/api/amiibo/ and reports how many unique names
 * resolve through src/data/rewards_zh.json zhNames (+ the composite "<name> - <variant>"
 * rule), then lists the remaining names grouped by series so they can be verified
 * against official sources and added in batches. Never edits any file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API_URL = 'https://amiiboapi.org/api/amiibo/';
const here = path.dirname(fileURLToPath(import.meta.url));
const rewards = JSON.parse(fs.readFileSync(path.resolve(here, '../src/data/rewards_zh.json'), 'utf8'));
const zhNames = rewards.zhNames ?? {};
const zhNamesBySeries = rewards.zhNamesBySeries ?? {};
const SUFFIXES = new Set([
  'Baseball', 'Soccer', 'Tennis', 'Golf', 'Horse Racing', 'Wedding', 'Cat', 'Gold Edition',
  'Silver Edition', 'Player 2', 'My Mario Wooden Blocks', 'Power Up Band', 'Metroid Dread',
  'Jacket', 'Coat', 'Kimono', 'Sweater', 'Dress', 'Alterna', 'Side Order', 'Splatoon Raiders',
]);

function zhFor(name, series) {
  const bySeries = zhNamesBySeries[name]?.[series];
  if (bySeries) return bySeries;
  if (zhNames[name]) return zhNames[name];
  const m = /^(.+?)\s+-\s+(.+)$/.exec(name);
  if (m && zhNames[m[1]] && SUFFIXES.has(m[2])) return `${zhNames[m[1]]}（${m[2]}）`;
  return null;
}

async function main() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let json;
  try {
    const res = await fetch(API_URL, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    json = await res.json();
  } finally {
    clearTimeout(timer);
  }
  const list = Array.isArray(json.amiibo) ? json.amiibo : [];
  const bySeries = new Map();
  const seen = new Set();
  let mapped = 0;
  for (const item of list) {
    const name = item.name;
    if (seen.has(name)) continue;
    seen.add(name);
    if (zhFor(name, item.amiiboSeries)) {
      mapped += 1;
      continue;
    }
    if (!bySeries.has(item.amiiboSeries)) bySeries.set(item.amiiboSeries, []);
    bySeries.get(item.amiiboSeries).push(name);
  }
  console.log(`Unique names: ${seen.size} | mapped: ${mapped} | missing: ${seen.size - mapped} (${((mapped / Math.max(1, seen.size)) * 100).toFixed(1)}%)`);
  console.log('Missing by series (top 15):');
  for (const [series, names] of [...bySeries.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 15)) {
    console.log(`  ${String(names.length).padStart(4)}  ${series}: ${names.slice(0, 6).join(' ; ')}${names.length > 6 ? ' ; …' : ''}`);
  }
}

main().catch((err) => {
  console.error('zh-coverage failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
