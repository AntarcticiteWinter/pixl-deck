#!/usr/bin/env node
/**
 * Weekly Amiibo snapshot sync.
 *
 * - Fetches the active official community API: https://amiiboapi.org/api/amiibo/
 * - Strictly validates HTTP 200, json.amiibo is an array, and count >= 900
 *   (protects the local snapshot from upstream outages / partial responses).
 * - Writes trimmed, normalized entries to src/data/amiibo_fallback.json only.
 *   NEVER touches src/data/rewards_zh.json or src/data/amiibo_extra.json.
 * - Contains no keys, no .bin data and no hardcoded API mirrors.
 */
import fs from 'node:fs';
import path from 'node:path';

const API_URL = 'https://amiiboapi.org/api/amiibo/';
const OUT_FILE = process.env.AMIIBO_SNAPSHOT_OUT || 'src/data/amiibo_fallback.json';
const MIN_COUNT = 900;
const TIMEOUT_MS = 30_000;
const HEX_1_8 = /^[0-9a-f]{1,8}$/;

function fail(message) {
  console.error(`[sync-amiibo] ERROR: ${message}`);
  process.exit(1);
}

function normalizeHex8(value) {
  if (value === null || value === undefined) return null;
  let hex = String(value).trim().toLowerCase();
  if (hex.startsWith('0x')) hex = hex.slice(2);
  if (!HEX_1_8.test(hex)) return null;
  return hex.padStart(8, '0');
}

function keyOf(item) {
  const head = normalizeHex8(item.head);
  const tail = normalizeHex8(item.tail);
  const variant = item.variant === undefined || item.variant === null || String(item.variant).trim() === ''
    ? null
    : normalizeHex8(item.variant);
  if (!head || !tail) return null;
  return variant ? `${head}_${tail}_${variant}` : `${head}_${tail}`;
}

async function main() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(API_URL, {
      headers: { Accept: 'application/json', 'User-Agent': 'PixlDeck-weekly-snapshot-sync' },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    fail(`request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  clearTimeout(timer);

  if (response.status !== 200) {
    fail(`HTTP ${response.status} (expected 200)`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch (err) {
    fail(`invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!payload || !Array.isArray(payload.amiibo)) {
    fail('invalid payload: json.amiibo is not an array');
  }
  if (payload.amiibo.length < MIN_COUNT) {
    fail(`upstream returned only ${payload.amiibo.length} entries (minimum ${MIN_COUNT}); refusing to overwrite snapshot`);
  }

  const items = [];
  const seen = new Set();
  let skipped = 0;
  for (const raw of payload.amiibo) {
    if (!raw || typeof raw !== 'object') {
      skipped += 1;
      continue;
    }
    const head = normalizeHex8(raw.head);
    const tail = normalizeHex8(raw.tail);
    const hasVariant = raw.variant !== undefined && raw.variant !== null && String(raw.variant).trim() !== '';
    const variant = hasVariant ? normalizeHex8(raw.variant) : null;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!head || !tail || !name || (hasVariant && !variant)) {
      skipped += 1;
      continue;
    }
    const key = variant ? `${head}_${tail}_${variant}` : `${head}_${tail}`;
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);

    const release = {};
    if (raw.release && typeof raw.release === 'object') {
      for (const [region, date] of Object.entries(raw.release)) {
        if (typeof date === 'string' && date) release[region] = date;
      }
    }
    const amiiboSeries = typeof raw.amiiboSeries === 'string' && raw.amiiboSeries ? raw.amiiboSeries : 'Others';
    const gameSeries = typeof raw.gameSeries === 'string' && raw.gameSeries ? raw.gameSeries : 'Others';
    const type = typeof raw.type === 'string' && raw.type ? raw.type : 'Figure';
    const item = {
      amiiboSeries,
      character: typeof raw.character === 'string' && raw.character ? raw.character : name,
      gameSeries,
      head,
      tail,
    };
    if (variant) item.variant = variant;
    item.name = name;
    item.imgwebp = typeof raw.imgwebp === 'string' ? raw.imgwebp.trim() : '';
    item.image = typeof raw.image === 'string' ? raw.image.trim() : '';
    item.release = release;
    item.type = type;
    items.push(item);
  }

  if (items.length < MIN_COUNT) {
    fail(`only ${items.length} valid entries after filtering (minimum ${MIN_COUNT}); refusing to overwrite snapshot`);
  }

  const outPath = path.resolve(OUT_FILE);
  let previousKeys = new Set();
  let previousText = '';
  try {
    previousText = fs.readFileSync(outPath, 'utf8');
    const previous = JSON.parse(previousText);
    if (Array.isArray(previous)) {
      previousKeys = new Set(previous.map(keyOf).filter(Boolean));
    }
  } catch {
    // First run or unreadable previous file: treat everything as new.
  }

  const added = items.filter((item) => !previousKeys.has(keyOf(item))).length;
  const removed = [...previousKeys].filter((key) => !seen.has(key)).length;
  const nextText = `${JSON.stringify(items, null, 1)}\n`;

  if (previousText === nextText) {
    console.log(`[sync-amiibo] snapshot unchanged (${items.length} entries, ${skipped} skipped)`);
    return;
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, nextText);
  console.log(`[sync-amiibo] wrote ${items.length} entries to ${OUT_FILE} (+${added} new, -${removed} removed vs previous, ${skipped} skipped)`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
