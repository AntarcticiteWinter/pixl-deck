/**
 * Headless self-test for the Phase 2 BLE protocol + storage-safety layer.
 * Run with esbuild bundling into a temp file (no test framework needed):
 *   npx esbuild scripts/ble-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/ble-selftest.mjs
 *   node node_modules/.cache/ble-selftest.mjs
 */
import assert from 'node:assert/strict';
import { DemoAdapter } from '../src/services/ble/demoAdapter';
import {
  checkFixedFileExists,
  ensureFixedDir,
  FileExistsError,
  fixedDirPath,
  fixedFilePath,
  pickDrive,
  reconcileFixed,
  tempFilePath,
  uploadFixedBin,
  verifyUploadSize,
  writeTempBin,
} from '../src/services/ble/library';
import {
  buildFrame,
  ByteCursor,
  decodeMeta,
  encodeMeta,
  encodeString,
  encodeU32,
  PROBE_CMD,
  VFS_OPEN_READ,
  VFS_OPEN_WRITE,
} from '../src/services/ble/protocol';
import { normalizeAmiiboId } from '../src/services/amiibo/normalize';

async function main(): Promise<void> {
  /* ---------------- protocol encoding ---------------- */
  assert.equal(normalizeAmiiboId('0x01000000', '0x3530902'), '01000000_03530902');
  assert.equal(normalizeAmiiboId('01000000', '03530902', '0xAABBCCDD'), '01000000_03530902_aabbccdd');

  const str = encodeString('E:/Fixed/x.bin');
  assert.equal(str[0], 14);
  assert.equal(str.length, 16);
  assert.equal(new ByteCursor(str).string(), 'E:/Fixed/x.bin');

  assert.equal(VFS_OPEN_READ, 0x08);
  assert.equal(VFS_OPEN_WRITE, 0x16);
  const openPayload = new Uint8Array([...encodeString('E:/Fixed/x.bin'), ...encodeU32(VFS_OPEN_WRITE)]);
  const openFrame = buildFrame(0x12, openPayload);
  assert.equal(openFrame.length, 4 + 2 + 14 + 4);
  assert.equal(new DataView(openFrame.buffer).getUint32(4 + 2 + 14, true), 0x16);

  const meta = encodeMeta({ head: 0x01000000, tail: 0x03530902 });
  // type=3 has NO length byte: [metaSize=0x09][type=0x03][head u32 LE][tail u32 LE]
  assert.equal(meta.length, 10);
  assert.equal(meta[0], 0x09);
  assert.equal(meta[1], 0x03);
  assert.deepEqual([...meta.slice(2, 6)], [0x00, 0x00, 0x00, 0x01]);
  assert.deepEqual([...meta.slice(6, 10)], [0x02, 0x09, 0x53, 0x03]);
  const decoded = decodeMeta(meta.slice(1), meta[0]);
  assert.equal(decoded.head, 0x01000000);
  assert.equal(decoded.tail, 0x03530902);

  // 0x70 probe frame with 242B data => 247B total (ATT MTU 250 limit)
  const probe = buildFrame(PROBE_CMD, new Uint8Array(242 + 1));
  assert.equal(probe.length, 247);

  assert.deepEqual(verifyUploadSize(540, 540), { ok: true, exact: true });
  assert.equal(verifyUploadSize(540, 532).ok, true);
  assert.equal(verifyUploadSize(540, 572).ok, true);
  assert.equal(verifyUploadSize(540, 100).ok, false);

  /* ---------------- demo device end-to-end ---------------- */
  const adapter = new DemoAdapter();
  await adapter.connect();
  const drives = await adapter.listDrives();
  // Firmware quirk: bogus duplicate/abnormal entries must not beat the real external drive.
  drives.push({ status: 1, available: false, label: 'E', name: 'External Flash', totalBytes: 0, freeBytes: 0 });
  drives.push({ status: 0, available: true, label: '?', name: 'garbage', totalBytes: 1, freeBytes: 1 });
  const drive = pickDrive(drives);
  assert.equal(drive.label, 'E');
  assert.equal(drive.available, true);
  assert.ok(drive.freeBytes > 0);

  const key = '01000000_03530902';
  const bytes = new Uint8Array(540).fill(7);

  // Reconcile: fixed dir exists and is empty.
  let rec = await reconcileFixed(adapter, drive.label);
  assert.equal(rec.dirExists, true);
  assert.equal(rec.records.length, 0);

  // First upload creates Fixed/ if needed, writes, verifies size, updates meta.
  const upload = await uploadFixedBin(adapter, drive.label, key, bytes);
  assert.equal(upload.binding.size, 540);
  assert.equal(upload.binding.metaUpdated, true);
  assert.equal(upload.metaWarning, undefined);
  assert.equal(upload.path, `E:/Fixed/${key}.bin`);

  // Second upload MUST throw FileExistsError and leave the original intact.
  const altered = new Uint8Array(540).fill(9);
  await assert.rejects(() => uploadFixedBin(adapter, drive.label, key, altered), FileExistsError);
  const after = await adapter.readFile(upload.path);
  assert.equal(after[0], 7);

  // Case-insensitive existence check: uppercase filename on device still blocks upload.
  const upperKey = '08000100_003e0402';
  await adapter.writeFile(fixedFilePath(drive.label, upperKey).replace(upperKey, upperKey.toUpperCase()), new Uint8Array(532).fill(3));
  const checkUpper = await checkFixedFileExists(adapter, drive.label, upperKey);
  assert.equal(checkUpper.exists, true);
  assert.equal(checkUpper.entry?.name, `${upperKey.toUpperCase()}.bin`);
  await assert.rejects(() => uploadFixedBin(adapter, drive.label, upperKey, new Uint8Array(532)), FileExistsError);

  // Reconcile with an explicit 0x16 success: adopts both files (canonical lower + uppercase).
  rec = await reconcileFixed(adapter, drive.label);
  assert.equal(rec.listed, true);
  assert.equal(rec.dirExists, true);
  assert.deepEqual(rec.records.map((r) => r.key).sort(), [key, upperKey].sort());

  // Failed 0x1A (non-zero status) must not block binding: simulated by a subclass.
  class NoMetaAdapter extends DemoAdapter {
    override async updateMeta() {
      return { ok: false, status: 255, error: '固件不支持当前报文' };
    }
  }
  const noMeta = new NoMetaAdapter();
  await noMeta.connect();
  const metaWarnKey = '00000000_00340102';
  const warnRes = await uploadFixedBin(noMeta, 'E', metaWarnKey, new Uint8Array(540).fill(1));
  assert.equal(warnRes.binding.size, 540);
  assert.equal(warnRes.binding.metaUpdated, false);
  assert.ok(warnRes.metaWarning && warnRes.metaWarning.includes('0x1A'));

  // Temp mode writes only _temp_spin.bin and leaves Fixed/ untouched.
  const fixedBefore = (await adapter.listDir(fixedDirPath(drive.label))).map((e) => e.name).sort();
  const tempRes = await writeTempBin(adapter, drive.label, new Uint8Array(572).fill(5));
  assert.equal(tempRes.path, tempFilePath(drive.label));
  assert.equal(tempRes.size, 572);
  const fixedAfter = (await adapter.listDir(fixedDirPath(drive.label))).map((e) => e.name).sort();
  assert.deepEqual(fixedAfter, fixedBefore);

  // ensureFixedDir recreates a missing Fixed directory with 0x17 semantics.
  for (const name of fixedAfter) await adapter.removePath(`E:/Fixed/${name}`);
  await adapter.removePath('E:/Fixed');
  await assert.rejects(() => adapter.listDir('E:/Fixed'));
  // Missing Fixed directory => 0x16 non-zero => no real listing; callers must NOT update bindings.
  const missing = await reconcileFixed(adapter, drive.label);
  assert.equal(missing.listed, false);
  assert.equal(missing.dirExists, false);
  const missingCheck = await checkFixedFileExists(adapter, drive.label, key);
  assert.equal(missingCheck.listed, false);
  assert.equal(missingCheck.exists, false);
  const recreated = await ensureFixedDir(adapter, drive.label);
  assert.ok(Array.isArray(recreated));

  await adapter.disconnect();
  console.log('BLE self-test passed: protocol encoding, drive selection, anti-overwrite, reconcile, temp isolation, 0x1A warning tolerance.');
}

main().catch((err) => {
  console.error('BLE self-test failed:', err);
  process.exit(1);
});
