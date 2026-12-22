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
  scanDeviceInventory,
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
import {
  assessBatchSpace,
  estimateFixedBytes,
  FIXED_CLUSTER_BYTES,
  planBatchWrite,
  RESERVED_FREE_BYTES,
  runBatchFixedWrite,
} from '../src/services/ble/batch';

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

  /* ------------------------- batch write safety ------------------------- */
  // 4 KB cluster estimate + 128 KB reserved space pre-check.
  assert.equal(FIXED_CLUSTER_BYTES, 4096);
  assert.equal(RESERVED_FREE_BYTES, 128 * 1024);
  assert.equal(estimateFixedBytes(3), 12288);
  assert.equal(assessBatchSpace(0, 0).ok, true);
  // Exactly fits: 256 KB free - 128 KB reserved = 128 KB usable = 32 cards * 4 KB.
  assert.equal(assessBatchSpace(32, 256 * 1024).ok, true);
  assert.equal(assessBatchSpace(33, 256 * 1024).ok, false);
  assert.equal(assessBatchSpace(33, 256 * 1024).shortfallBytes, 4096);
  assert.equal(assessBatchSpace(1, RESERVED_FREE_BYTES).ok, false);
  assert.equal(assessBatchSpace(1, RESERVED_FREE_BYTES + 4096).ok, true);

  const batchAdapter = new DemoAdapter();
  await batchAdapter.connect();
  const zeroKey = new Uint8Array(160); // synthetic all-zero test key, never a real key
  const batchA = '0a0a0a0a_01010101';
  const batchB = '0b0b0b0b_02020202';
  const batchV3 = '0c0c0c0c_03030303_00000001';
  const batchCards = [
    { key: batchA, name: 'Batch A' },
    { key: batchB, name: 'Batch B' },
    { key: batchV3, name: 'Batch V3', variant: '00000001' },
  ];

  // Insufficient space MUST be blocked by planBatchWrite (e.g. 20 cards -> 80 KB, usable 32 KB).
  const blocked = planBatchWrite({
    cards: batchCards,
    skipV3: true,
    knownBoundKeys: [],
    freeBytes: RESERVED_FREE_BYTES + 32 * 1024,
  });
  assert.equal(blocked.planned.length, 2);
  assert.equal(blocked.skippedV3.length, 1);
  assert.equal(blocked.space.neededBytes, 8192);
  assert.equal(blocked.ok, true, '8 KB needed fits into 32 KB usable');
  const blockedMore = planBatchWrite({
    cards: Array.from({ length: 20 }, (_, i) => ({ key: `0a0a0a0a_000000${String(i).padStart(2, '0')}`, name: `N${i}` })),
    skipV3: false,
    knownBoundKeys: [],
    freeBytes: RESERVED_FREE_BYTES + 32 * 1024,
  });
  assert.equal(blockedMore.ok, false);
  assert.ok(blockedMore.error && blockedMore.error.includes('空间不足') && blockedMore.error.includes('4 KB'));

  // Pre-existing file MUST be skipped and never overwritten; bound keys excluded from estimate.
  const existingBytes = new Uint8Array(540).fill(0xaa);
  await uploadFixedBin(batchAdapter, 'E', batchA, existingBytes);
  const plan = planBatchWrite({
    cards: batchCards,
    skipV3: true,
    knownBoundKeys: [batchA],
    freeBytes: 1024 * 1024,
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.planned.map((c) => c.key), [batchB]);
  assert.equal(plan.skippedKnownBound.length, 1);
  assert.equal(plan.skippedV3.length, 1);

  const batchRun = await runBatchFixedWrite(batchAdapter, 'E', batchCards, { keyRetail: zeroKey, skipV3: true });
  assert.deepEqual(
    batchRun.items.map((i) => i.status),
    ['skipped-exists', 'written', 'skipped-v3'],
  );
  assert.equal(batchRun.written, 1);
  assert.equal(batchRun.skippedExists, 1);
  assert.equal(batchRun.skippedV3, 1);
  assert.equal(batchRun.failed, 0);
  assert.equal(batchRun.aborted, false);
  assert.equal(batchRun.stopped, false);
  // Original bytes untouched (first byte still 0xAA), new card written with full 540B.
  const aAfter = await batchAdapter.readFile(fixedFilePath('E', batchA));
  assert.equal(aAfter.length, 540);
  assert.equal(aAfter[0], 0xaa);
  const bAfter = await batchAdapter.readFile(fixedFilePath('E', batchB));
  assert.equal(bAfter.length, 540);
  assert.equal(bAfter[0], 0x04, 'generated dump starts with NTAG215 UID byte 0x04');
  // V3 card was skipped by option and no file was created.
  const afterSkip = await batchAdapter.listDir(fixedDirPath('E'));
  assert.equal(afterSkip.some((e) => e.name.toLowerCase() === `${batchV3}.bin`), false);

  // V3 card is generated when skipV3 is disabled.
  const v3Run = await runBatchFixedWrite(batchAdapter, 'E', [{ key: batchV3, name: 'Batch V3', variant: '00000001' }], {
    keyRetail: zeroKey,
    skipV3: false,
  });
  assert.equal(v3Run.items[0].status, 'written');
  assert.equal((await batchAdapter.readFile(fixedFilePath('E', batchV3))).length, 540);

  // Safe stop mid-way: completes only the in-flight card, leaves no partial file / leaked write,
  // and a follow-up run can resume and skip already-written cards.
  class TrackingAdapter extends DemoAdapter {
    activeWrites = 0;
    maxActiveWrites = 0;
    totalWrites = 0;
    override async writeFile(path: string, data: Uint8Array, onProgress?: (written: number, total: number) => void): Promise<void> {
      this.activeWrites += 1;
      this.totalWrites += 1;
      this.maxActiveWrites = Math.max(this.maxActiveWrites, this.activeWrites);
      try {
        await super.writeFile(path, data, onProgress);
      } finally {
        this.activeWrites -= 1;
      }
    }
  }
  const track = new TrackingAdapter();
  await track.connect();
  const stopCards = [
    { key: '0d0d0d0d_04040404', name: 'Stop 1' },
    { key: '0e0e0e0e_05050505', name: 'Stop 2' },
    { key: '0f0f0f0f_06060606', name: 'Stop 3' },
  ];
  let started = 0;
  const stoppedRun = await runBatchFixedWrite(track, 'E', stopCards, {
    keyRetail: zeroKey,
    skipV3: false,
    shouldStop: () => started >= 1, // stop requested after the first card started
    onStartItem: () => {
      started += 1;
    },
  });
  assert.deepEqual(
    stoppedRun.items.map((i) => i.status),
    ['written', 'not-run', 'not-run'],
  );
  assert.equal(stoppedRun.stopped, true);
  assert.equal(stoppedRun.aborted, false);
  assert.equal(stoppedRun.written, 1);
  assert.equal(stoppedRun.failed, 0);
  assert.equal(stoppedRun.remaining, 2);
  assert.equal(track.maxActiveWrites, 1, 'writes are strictly serialized');
  assert.equal(track.activeWrites, 0, 'no dangling write after safe stop');
  const stopState = await reconcileFixed(track, 'E');
  assert.deepEqual(stopState.records.map((r) => r.key), [stopCards[0].key]);
  // No partial second file was created; temp file untouched.
  assert.equal((await track.listDir(fixedDirPath('E'))).some((e) => e.name.startsWith(stopCards[1].key)), false);
  // Resume: remaining two cards are written; already-written card would be skipped by 0x16.
  const resumeRun = await runBatchFixedWrite(track, 'E', stopCards, { keyRetail: zeroKey, skipV3: false });
  assert.deepEqual(
    resumeRun.items.map((i) => i.status),
    ['skipped-exists', 'written', 'written'],
  );
  assert.equal((await track.readFile(fixedFilePath('E', stopCards[0].key)))[0], 0x04);
  await track.disconnect();
  await batchAdapter.disconnect();

  // Inventory scan: /Fixed names, /amiibo/data slot files, /amiibo, /amiidb, /mycards.
  // Demo seeds place known IDs in several folders; numbered slots must be read and parsed.
  const invAdapter = new DemoAdapter();
  await invAdapter.connect();
  const invProgress: Array<[number, number]> = [];
  const dumpsCached: string[] = [];
  const inv = await scanDeviceInventory(invAdapter, 'E', {
    onProgress: (done, total) => invProgress.push([done, total]),
    onDump: (key) => {
      dumpsCached.push(key);
    },
  });
  assert.equal(inv.cards['01000000_03530902']?.dir, '/amiibo/data');
  assert.equal(inv.cards['01810001_00440502']?.dir, '/amiibo/data');
  assert.equal(inv.cards['00000000_00340102']?.dir, '/amiibo');
  assert.equal(inv.cards['0a0b0c0d_0e0f1011']?.dir, '/amiidb');
  assert.equal(inv.cards['11223344_55667788']?.dir, '/mycards');
  assert.ok(inv.readCount >= 6, `expected >= 6 read files, got ${inv.readCount}`);
  assert.deepEqual([...new Set(dumpsCached)].sort(), ['00000000_00340102', '01000000_03530902', '01810001_00440502', '0a0b0c0d_0e0f1011', '11223344_55667788']);
  assert.ok(invProgress.length >= 2);
  await invAdapter.disconnect();

  console.log(
    'BLE self-test passed: protocol encoding, drive selection, anti-overwrite, reconcile, temp isolation, 0x1A warning tolerance, batch space precheck, skip-existing, V3 option, safe-stop, device inventory scan.',
  );
}

main().catch((err) => {
  console.error('BLE self-test failed:', err);
  process.exit(1);
});
