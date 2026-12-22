import JSZip from 'jszip';
import type { BindingRecord } from '../../types';
import type { DeviceAdapter, DriveInfo, RemoteEntry } from './types';
import {
  COMMON_NTAG215_SIZES,
  isMissingDirError,
  validateRemotePath,
  VfsCommandError,
} from './protocol';
import { hexToUint32, normalizeAmiiboId, parseAmiiboKey } from '../amiibo/normalize';
import { parseAmiiboIdFromDump } from '../amiibo/keyGenerator';

export const FIXED_DIR_NAME = 'Fixed';
export const TEMP_FILE_NAME = '_temp_spin.bin';

export class DriveSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveSelectionError';
  }
}

/** Raised when an existing Fixed/<key>.bin is found — it is sacred and must never be overwritten. */
export class FileExistsError extends Error {
  readonly existingName: string;
  readonly existingSize: number;
  readonly path: string;

  constructor(existingName: string, existingSize: number, path: string) {
    super(`固定卡文件已存在：${path}（${existingSize}B），已禁止覆盖`);
    this.name = 'FileExistsError';
    this.existingName = existingName;
    this.existingSize = existingSize;
    this.path = path;
  }
}

export class UploadVerifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadVerifyError';
  }
}

export class DeviceLibraryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceLibraryError';
  }
}

/* --------------------------------- drives -------------------------------- */

function driveScore(d: DriveInfo): number {
  let score = 0;
  if (d.available) score += 1000;
  if (/external/i.test(d.name)) score += 100;
  if (d.totalBytes > 0) score += 10;
  score += Math.min(d.totalBytes, 1e9) / 1e9;
  return score;
}

/**
 * Pick the drive to operate on.
 * - Only single-letter A-Z labels are valid.
 * - Firmware quirk: the internal-drive branch of 0x10 reads the external driver, producing a
 *   bogus duplicate entry. We dedupe by label (keeping the most plausible record) and always
 *   prefer an available "E" (External Flash) drive.
 */
export function pickDrive(drives: DriveInfo[]): DriveInfo {
  const byLabel = new Map<string, DriveInfo>();
  for (const drive of drives) {
    const label = (drive.label || '').toUpperCase();
    if (!/^[A-Z]$/.test(label)) continue;
    const normalized: DriveInfo = { ...drive, label };
    const prev = byLabel.get(label);
    if (!prev || driveScore(normalized) > driveScore(prev)) {
      byLabel.set(label, normalized);
    }
  }
  const ext = byLabel.get('E');
  if (ext && ext.available) return ext;
  const available = [...byLabel.values()].filter((d) => d.available).sort((a, b) => driveScore(b) - driveScore(a));
  if (available.length > 0) return available[0];
  if (ext) return ext;
  if (byLabel.size > 0) return [...byLabel.values()][0];
  throw new DriveSelectionError('设备未返回任何可用磁盘（0x10）');
}

export function driveRoot(driveLabel: string): string {
  return `${driveLabel.toUpperCase()}:/`;
}

export function fixedDirPath(driveLabel: string): string {
  return `${driveLabel.toUpperCase()}:/${FIXED_DIR_NAME}`;
}

export function fixedFileName(key: string): string {
  return `${key}.bin`;
}

export function fixedFilePath(driveLabel: string, key: string): string {
  return `${fixedDirPath(driveLabel)}/${fixedFileName(key)}`;
}

export function tempFilePath(driveLabel: string): string {
  return `${driveLabel.toUpperCase()}:/${TEMP_FILE_NAME}`;
}

/* --------------------------------- helpers -------------------------------- */

export function findEntryCaseInsensitive(entries: RemoteEntry[], fileName: string): RemoteEntry | undefined {
  const target = fileName.toLowerCase();
  return entries.find((entry) => entry.name.toLowerCase() === target);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isFirmwareBelow(version: string | undefined, minimum: string): boolean {
  const parse = (value: string): [number, number, number] | null => {
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(value);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const cur = version ? parse(version) : null;
  const min = parse(minimum);
  if (!cur || !min) return false;
  for (let i = 0; i < 3; i += 1) {
    if (cur[i] !== min[i]) return cur[i] < min[i];
  }
  return false;
}

export interface SizeCheck {
  ok: boolean;
  exact: boolean;
  note?: string;
}

/** Accept exact byte length, or any pairing of the documented NTAG215 dump sizes (532 / 540 / 572). */
export function verifyUploadSize(expected: number, actual: number): SizeCheck {
  if (expected === actual) return { ok: true, exact: true };
  const known = COMMON_NTAG215_SIZES as readonly number[];
  if (known.includes(expected) && known.includes(actual)) {
    return {
      ok: true,
      exact: false,
      note: `设备报告 ${actual}B（常见 NTAG215 dump 规格），与上传 ${expected}B 略有差异，已按兼容模式通过`,
    };
  }
  return { ok: false, exact: false };
}

/* ---------------------------------- VFS ----------------------------------- */

/**
 * Ensure Fixed/ exists before first use:
 * - 0x16 success -> return listing
 * - 0x16 failure with VfsCommandError status 1 (firmware open_dir -> DF_STATUS_ERR, same code
 *   for "not found"; see _ref_pixl df_proto_vfs.c:201-206) -> 0x17 create
 * - 0x17 may also fail with status 1 if the directory already exists, so always re-list to decide
 */
export async function ensureFixedDir(adapter: DeviceAdapter, driveLabel: string): Promise<RemoteEntry[]> {
  const dir = fixedDirPath(driveLabel);
  try {
    return await adapter.listDir(dir);
  } catch (err) {
    if (!isMissingDirError(err)) throw err;
  }
  try {
    await adapter.createDir(dir);
  } catch (createErr) {
    // 0x17 may fail if the directory was created concurrently; verify before giving up.
    try {
      return await adapter.listDir(dir);
    } catch {
      throw createErr;
    }
  }
  return adapter.listDir(dir);
}

export interface ReconcileResult {
  /** true ONLY when 0x16 returned status 0 (a real directory listing was received). */
  listed: boolean;
  dirExists: boolean;
  entries: RemoteEntry[];
  records: BindingRecord[];
}

/**
 * Mirror ${DRIVE}/Fixed/ into local binding records.
 * - Binding state is updated ONLY when 0x16 succeeds (listed === true, explicit real listing).
 *   If Fixed/ is absent (firmware DIR_READ returns DF_STATUS_ERR = 1) or any error occurs, callers
 *   must keep the previous binding state untouched.
 * - With a real listing: files named <normalized-key>.bin are adopted/refreshed; local bindings
 *   whose file no longer exists are dropped (unbound). Scan progress (count / daily / favorite)
 *   lives in a separate IndexedDB store and is NEVER touched here.
 */
export async function reconcileFixed(
  adapter: DeviceAdapter,
  driveLabel: string,
  existing: Record<string, BindingRecord> = {},
): Promise<ReconcileResult> {
  const dir = fixedDirPath(driveLabel);
  let entries: RemoteEntry[];
  try {
    entries = await adapter.listDir(dir);
  } catch (err) {
    // _ref_pixl df_proto_vfs.c: open_dir failure -> DF_STATUS_ERR (1). No real listing obtained.
    if (isMissingDirError(err)) {
      return { listed: false, dirExists: false, entries: [], records: [] };
    }
    throw err;
  }

  const now = Date.now();
  const records: BindingRecord[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== 'file') continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.bin')) continue;
    const base = lower.slice(0, -4);
    const parsed = parseAmiiboKey(base);
    if (!parsed || parsed.key !== base) continue;
    if (seen.has(parsed.key)) continue;
    seen.add(parsed.key);
    const prev = existing[parsed.key];
    records.push({
      key: parsed.key,
      head: parsed.head,
      tail: parsed.tail,
      ...(parsed.variant ? { variant: parsed.variant } : {}),
      fileName: fixedFileName(parsed.key),
      size: entry.size,
      boundAt: prev?.boundAt ?? now,
      lastVerifiedAt: now,
      metaUpdated: prev?.metaUpdated ?? (entry.meta.head !== null && entry.meta.tail !== null),
    });
  }
  return { listed: true, dirExists: true, entries, records };
}

export interface CheckFixedResult {
  /** true only when 0x16 returned status 0. */
  listed: boolean;
  exists: boolean;
  entry?: RemoteEntry;
  dirExists: boolean;
}

/** Fresh 0x16 listing of Fixed/ with a case-insensitive existence check for <key>.bin. */
export async function checkFixedFileExists(
  adapter: DeviceAdapter,
  driveLabel: string,
  key: string,
): Promise<CheckFixedResult> {
  const dir = fixedDirPath(driveLabel);
  let entries: RemoteEntry[];
  try {
    entries = await adapter.listDir(dir);
  } catch (err) {
    if (isMissingDirError(err)) return { listed: false, exists: false, dirExists: false };
    throw err;
  }
  const entry = findEntryCaseInsensitive(entries, fixedFileName(key));
  return { listed: true, exists: Boolean(entry), ...(entry ? { entry } : {}), dirExists: true };
}

/* --------------------------------- upload --------------------------------- */

export interface UploadFixedOptions {
  onProgress?: (written: number, total: number) => void;
  /** Metadata (0x1A) is best-effort; never blocks binding. */
  skipMeta?: boolean;
}

export interface UploadFixedResult {
  binding: BindingRecord;
  metaWarning?: string;
  sizeNote?: string;
  path: string;
}

/**
 * Upload a dump to ${DRIVE}/Fixed/${key}.bin with hard anti-overwrite guarantees:
 *   1. validates path/key lengths
 *   2. ensures Fixed/ exists (0x17)
 *   3. fresh 0x16 check, case-insensitive — aborts if the file exists
 *   4. 0x12(0x16 CREATE|TRUNC|WRITEONLY) -> 0x15 chunks -> 0x13 close
 *   5. 0x16 read-back size check (tolerates 532/540/572)
 *   6. best-effort 0x1A metadata (head/tail LE u32); failure only logs a warning
 */
export async function uploadFixedBin(
  adapter: DeviceAdapter,
  driveLabel: string,
  key: string,
  data: Uint8Array,
  options: UploadFixedOptions = {},
): Promise<UploadFixedResult> {
  const parsed = parseAmiiboKey(key);
  if (!parsed || parsed.key !== key) throw new DeviceLibraryError(`非法 amiibo 主键：${key}`);
  if (data.length === 0) throw new DeviceLibraryError('待上传的 .bin 文件为空');
  const fileName = fixedFileName(key);
  const path = fixedFilePath(driveLabel, key);
  validateRemotePath(path, 'file');

  const entries = await ensureFixedDir(adapter, driveLabel);
  const existing = findEntryCaseInsensitive(entries, fileName);
  if (existing) {
    const existingPath = `${fixedDirPath(driveLabel)}/${existing.name}`;
    throw new FileExistsError(existing.name, existing.size, existingPath);
  }

  await adapter.writeFile(path, data, options.onProgress);

  // Read-back verification via fresh 0x16 listing.
  const after = await adapter.listDir(fixedDirPath(driveLabel));
  const found = after.find((e) => e.type === 'file' && e.name.toLowerCase() === fileName.toLowerCase());
  if (!found) {
    throw new UploadVerifyError('写入并关闭文件后，目录中未找到目标文件，绑定未保存');
  }
  const sizeCheck = verifyUploadSize(data.length, found.size);
  if (!sizeCheck.ok) {
    let cleaned = false;
    try {
      await adapter.removePath(`${fixedDirPath(driveLabel)}/${found.name}`);
      cleaned = true;
    } catch {
      /* keep original verification error */
    }
    throw new UploadVerifyError(
      `写入后大小校验失败：期望 ${data.length}B，设备报告 ${found.size}B${cleaned ? '（已尝试清理不完整副本）' : ''}`,
    );
  }

  let metaUpdated = false;
  let metaWarning: string | undefined;
  if (!options.skipMeta) {
    try {
      const res = await adapter.updateMeta(path, {
        head: hexToUint32(parsed.head),
        tail: hexToUint32(parsed.tail),
      });
      if (res.ok) {
        metaUpdated = true;
      } else {
        // Non-zero status from 0x1A is a warning only; the binding still succeeds.
        metaWarning = `文件元信息（0x1A head/tail）写入未生效：${res.error ?? `status ${res.status}`}，不影响固定卡绑定`;
      }
    } catch (err) {
      metaWarning = `文件元信息（0x1A head/tail）写入异常：${errorText(err)}，不影响固定卡绑定`;
    }
  }

  const now = Date.now();
  const binding: BindingRecord = {
    key,
    head: parsed.head,
    tail: parsed.tail,
    ...(parsed.variant ? { variant: parsed.variant } : {}),
    fileName: found.name.toLowerCase() === fileName.toLowerCase() ? fileName : found.name,
    size: found.size,
    boundAt: now,
    lastVerifiedAt: now,
    metaUpdated,
  };

  return {
    binding,
    path,
    ...(metaWarning ? { metaWarning } : {}),
    ...(sizeCheck.note ? { sizeNote: sizeCheck.note } : {}),
  };
}

/* ------------------------------- temp new card ----------------------------- */

export interface TempWriteResult {
  path: string;
  size: number;
  sizeNote?: string;
}

/**
 * Temp new-card mode ONLY touches ${DRIVE}/_temp_spin.bin and never enters Fixed/.
 * Overwriting this single temp file is intentional.
 */
export async function writeTempBin(
  adapter: DeviceAdapter,
  driveLabel: string,
  data: Uint8Array,
  onProgress?: (written: number, total: number) => void,
): Promise<TempWriteResult> {
  if (data.length === 0) throw new DeviceLibraryError('待写入的 .bin 文件为空');
  const path = tempFilePath(driveLabel);
  validateRemotePath(path, 'file');
  if (path.toLowerCase().includes(`/${FIXED_DIR_NAME.toLowerCase()}/`)) {
    throw new DeviceLibraryError('安全拦截：临时模式禁止触碰 Fixed 目录');
  }
  await adapter.writeFile(path, data, onProgress);

  let actualSize = data.length;
  let sizeNote: string | undefined;
  try {
    const rootEntries = await adapter.listDir(driveRoot(driveLabel));
    const found = rootEntries.find((e) => e.type === 'file' && e.name.toLowerCase() === TEMP_FILE_NAME);
    if (!found) throw new UploadVerifyError('临时文件写入后未在根目录出现');
    const check = verifyUploadSize(data.length, found.size);
    if (!check.ok) {
      throw new UploadVerifyError(`临时文件大小校验失败：期望 ${data.length}B，设备报告 ${found.size}B`);
    }
    actualSize = found.size;
    sizeNote = check.note;
  } catch (err) {
    if (err instanceof VfsCommandError) throw err;
    // Verification failed for a freshly written temp file: clean it up, it is safe to drop.
    try {
      await adapter.removePath(path);
    } catch {
      /* ignore */
    }
    throw err;
  }
  return { path, size: actualSize, ...(sizeNote ? { sizeNote } : {}) };
}

/* --------------------------------- backup --------------------------------- */

export interface FixedFileInfo {
  name: string;
  size: number;
}

export async function listFixedFiles(adapter: DeviceAdapter, driveLabel: string): Promise<FixedFileInfo[]> {
  let entries: RemoteEntry[];
  try {
    entries = await adapter.listDir(fixedDirPath(driveLabel));
  } catch (err) {
    if (isMissingDirError(err)) return [];
    throw err;
  }
  return entries
    .filter((e) => e.type === 'file')
    .map((e) => ({ name: e.name, size: e.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function readFixedFile(adapter: DeviceAdapter, driveLabel: string, fileName: string): Promise<Uint8Array> {
  if (fileName.includes('/') || fileName.includes('\\')) throw new DeviceLibraryError('非法文件名');
  const path = `${fixedDirPath(driveLabel)}/${fileName}`;
  validateRemotePath(path, 'file');
  return adapter.readFile(path);
}

export interface BackupZipResult {
  blob: Blob;
  count: number;
  failed: Array<{ name: string; error: string }>;
}

export async function buildFixedBackupZip(
  adapter: DeviceAdapter,
  driveLabel: string,
  onProgress?: (done: number, total: number, currentName: string) => void,
): Promise<BackupZipResult> {
  const files = await listFixedFiles(adapter, driveLabel);
  if (files.length === 0) throw new DeviceLibraryError('Fixed 目录中没有可备份的文件');
  const zip = new JSZip();
  const failed: Array<{ name: string; error: string }> = [];
  let done = 0;
  for (const file of files) {
    onProgress?.(done, files.length, file.name);
    try {
      const bytes = await readFixedFile(adapter, driveLabel, file.name);
      zip.file(file.name, bytes);
    } catch (err) {
      failed.push({ name: file.name, error: errorText(err) });
    }
    done += 1;
    onProgress?.(done, files.length, file.name);
  }
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return { blob, count: files.length - failed.length, failed };
}

/* --------------------------- device .bin candidates ------------------------ */

export interface DeviceBinCandidate {
  path: string;
  dir: string;
  name: string;
  size: number;
}

/**
 * Common directories scanned for existing .bin files.
 * `/amiibo/data` is where the built-in Pixl.js Amiibo Database stores saved cards (`%02d.bin`).
 */
export const DEFAULT_SCAN_PREFIXES = [
  '/',
  '/Fixed',
  '/amiibo/data',
  '/amiibo',
  '/amiidb',
  '/amiibolink',
] as const;

export interface ResolvedScanDir {
  /** Normalized prefix: '' for root, otherwise '/foo' (no trailing slash). */
  prefix: string;
  /** Full device folder path, e.g. 'E:/amiidb' or 'E:/'. */
  path: string;
  label: string;
}

/**
 * Normalizes a user-supplied scan directory: accepts '/amiidb', 'amiidb', 'E:/amiidb/'
 * or 'E:\\amiidb', strips leading/trailing slashes, and validates the firmware folder-path limit.
 */
export function resolveScanPrefix(
  raw: string,
  driveLabel: string,
): { ok: true; dir: ResolvedScanDir } | { ok: false; message: string } {
  const label = driveLabel.toUpperCase();
  let value = raw.trim().replace(/\\/g, '/');
  if (!value) return { ok: false, message: '扫描目录不能为空' };
  const driveMatch = /^[A-Za-z]:(\/.*)?$/.exec(value);
  if (driveMatch) value = driveMatch[1] ?? '/';
  if (!value.startsWith('/')) value = `/${value}`;
  value = value.replace(/\/{2,}/g, '/');
  if (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
  if (value === '/') return { ok: true, dir: { prefix: '', path: `${label}:/`, label: '根目录 /' } };
  if (value.split('/').filter(Boolean).some((seg) => seg === '.' || seg === '..')) {
    return { ok: false, message: '扫描目录不能包含 . 或 ..' };
  }
  const path = `${label}:${value}`;
  try {
    validateRemotePath(path, 'folder');
  } catch (err) {
    return { ok: false, message: errorText(err) };
  }
  return { ok: true, dir: { prefix: value, path, label: value } };
}

/** Shallow scan of the selected directories (defaults: root, /amiibo, /Fixed, /amiidb). */
export async function listDeviceBinCandidates(
  adapter: DeviceAdapter,
  driveLabel: string,
  prefixes: string[] = [...DEFAULT_SCAN_PREFIXES],
): Promise<DeviceBinCandidate[]> {
  const label = driveLabel.toUpperCase();
  const dirs: ResolvedScanDir[] = [];
  const seenDirs = new Set<string>();
  for (const prefix of prefixes) {
    const res = resolveScanPrefix(prefix, label);
    if (!res.ok) continue;
    const key = res.dir.path.toLowerCase();
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    dirs.push(res.dir);
  }
  const found: DeviceBinCandidate[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let entries: RemoteEntry[];
    try {
      entries = await adapter.listDir(dir.path);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.type !== 'file') continue;
      const lowerName = entry.name.toLowerCase();
      if (!lowerName.endsWith('.bin')) continue;
      // System / key files are not card dumps; tiny blobs are not NTAG215 dumps.
      if (lowerName === 'key_retail.bin' || lowerName === 'settings.bin') continue;
      if (entry.size < 400) continue;
      const path = dir.prefix ? `${label}:${dir.prefix}/${entry.name}` : `${label}:/${entry.name}`;
      const lower = path.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      found.push({ path, dir: dir.path, name: entry.name, size: entry.size });
      if (found.length >= 200) return found;
    }
  }
  return found;
}


/* --------------------------- device inventory ----------------------------- */

/**
 * Directories searched after a VFS connection to know which catalog cards the device already
 * holds. `/Fixed` is parsed from `<key>.bin` filenames (no reads); other folders store cards under
 * slot numbers (`/amiibo/data/00.bin` built-in database, `/amiibolink/00.bin` slots, ...) so each
 * candidate is read once (0x12/0x14/0x13) and its plaintext ID at 0x54..0x5F parsed.
 */
export const INVENTORY_DIRS = [
  '/Fixed',
  '/amiibo/data',
  '/amiibo',
  '/amiidb',
  '/mycards',
  '/amiibolink',
] as const;

export interface DeviceInventoryEntry {
  key: string;
  path: string;
  name: string;
  size: number;
  /** Folder on the device, e.g. '/Fixed' or '/amiibo/data'. */
  dir: string;
}

export interface DeviceInventoryScanOptions {
  dirs?: readonly string[];
  /** Max number of non-Fixed slot files read per scan (dumps are tiny; this only caps latency). */
  maxReads?: number;
  /**
   * Persistent memo of already-read files (`${path}|${size}` keys). Files present in the set
   * are skipped WITHOUT re-reading (their parsed dump is already cached), which makes every
   * connect after the first dramatically faster. The `/amiibolink` slots are always re-read:
   * their contents legitimately change via direct push / phone apps at constant size.
   */
  seenFiles?: Map<string, string>;
  onProgress?: (done: number, total: number, current: string) => void;
  /** Called for every file whose bytes were read (Fixed files are not read). */
  onDump?: (key: string, bytes: Uint8Array, entry: DeviceInventoryEntry) => void | Promise<void>;
}

export interface DeviceInventoryScanResult {
  cards: Record<string, DeviceInventoryEntry>;
  readCount: number;
  skipped: number;
  dirs: string[];
}

export async function scanDeviceInventory(
  adapter: DeviceAdapter,
  driveLabel: string,
  options: DeviceInventoryScanOptions = {},
): Promise<DeviceInventoryScanResult> {
  const label = driveLabel.toUpperCase();
  const cards: Record<string, DeviceInventoryEntry> = {};
  const dirs: string[] = [];
  interface PendingRead {
    dir: string;
    path: string;
    name: string;
    size: number;
    memoKey: string;
    memoizable: boolean;
  }
  const pending: PendingRead[] = [];

  for (const dir of options.dirs ?? INVENTORY_DIRS) {
    let entries: RemoteEntry[];
    try {
      entries = await adapter.listDir(`${label}:${dir}`);
    } catch {
      continue;
    }
    dirs.push(dir);
    for (const entry of entries) {
      if (entry.type !== 'file') continue;
      const lower = entry.name.toLowerCase();
      if (!lower.endsWith('.bin')) continue;
      if (lower === 'key_retail.bin' || lower === 'settings.bin') continue;
      if (entry.size < 400 || entry.size > 1200) continue;
      const path = `${label}:${dir}/${entry.name}`;
      if (dir === '/Fixed') {
        const base = lower.slice(0, -4);
        const parsed = parseAmiiboKey(base);
        if (parsed && parsed.key === base && !cards[parsed.key]) {
          cards[parsed.key] = { key: parsed.key, path, name: entry.name, size: entry.size, dir };
        }
        continue;
      }
      // Memoized files skip the (slow) BLE read entirely: their dump is already cached
      // locally and their size is unchanged. AmiiboLink slots always re-read because their
      // contents legitimately change via direct push / phone apps at a constant size.
      const memoizable = dir !== '/amiibolink';
      const memoKey = `${path}|${entry.size}`;
      const seenKey = memoizable ? options.seenFiles?.get(memoKey) : undefined;
      if (seenKey) {
        if (!cards[seenKey]) {
          cards[seenKey] = { key: seenKey, path, name: entry.name, size: entry.size, dir };
        }
        continue;
      }
      pending.push({ dir, path, name: entry.name, size: entry.size, memoKey, memoizable });
    }
  }

  const limit = Math.min(pending.length, Math.max(0, options.maxReads ?? 120));
  let readCount = 0;
  let skipped = 0;
  for (let i = 0; i < limit; i += 1) {
    const item = pending[i];
    options.onProgress?.(i, limit, item.path);
    try {
      const bytes = await adapter.readFile(item.path);
      const id = parseAmiiboIdFromDump(bytes);
      if (!id) {
        skipped += 1;
        continue;
      }
      const key = normalizeAmiiboId(id.head, id.tail, id.variant);
      if (item.memoizable && options.seenFiles) {
        options.seenFiles.set(item.memoKey, key);
      }
      const existing = cards[key];
      const entry: DeviceInventoryEntry = existing ?? {
        key,
        path: item.path,
        name: item.name,
        size: bytes.length,
        dir: item.dir,
      };
      if (!existing) cards[key] = entry;
      readCount += 1;
      if (options.onDump) await options.onDump(key, bytes, entry);
    } catch {
      skipped += 1;
    }
  }
  options.onProgress?.(limit, limit, '');
  return { cards, readCount, skipped, dirs };
}
