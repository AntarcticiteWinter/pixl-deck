/**
 * Headless crypto self-test for the pure-browser NTAG215 generator.
 * Uses ONLY fake keys generated inside this script (all-zero key + deterministic
 * fake 160-byte key). No real key_retail.bin or real card dump is involved.
 *
 *   npx esbuild scripts/keygen-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/keygen-selftest.mjs
 *   node node_modules/.cache/keygen-selftest.mjs
 */
import assert from 'node:assert/strict';
import {
  AmiiboGeneratorUnavailableError,
  KEY_RETAIL_SIZE,
  NTAG215_SIZE,
  buildPlainAmiibo,
  computeBcc,
  generateAmiiboDump,
  generateUid,
  getCryptoSupport,
  loadMasterKeys,
  packAmiibo,
  parseAmiiboIdFromDump,
  readU32LE,
  unpackAmiibo,
  validateKeyRetailBuffer,
} from '../src/services/amiibo/keyGenerator';

function fakeStructuredKey(): Uint8Array {
  // Deterministic, non-secret test key with realistic master-key structure:
  // hmacKey(16) typeString(14 incl. NUL) rfu(1) magicSize(1) magic(16) xorPad(32) x2.
  const key = new Uint8Array(KEY_RETAIL_SIZE);
  for (let i = 0; i < KEY_RETAIL_SIZE; i += 1) key[i] = (i * 37 + 11) & 0xff;
  const writeBlock = (offset: number, type: string) => {
    key.fill(0, offset + 16, offset + 30);
    for (let i = 0; i < type.length && i < 13; i += 1) key[offset + 16 + i] = type.charCodeAt(i);
    key[offset + 30] = 0;
    key[offset + 31] = 16; // magicBytesSize
  };
  writeBlock(0, 'nfc3d-data');
  writeBlock(80, 'nfc3d-tag');
  return key;
}

async function main(): Promise<void> {
  /* ---------------------------- validation rules --------------------------- */
  assert.equal(validateKeyRetailBuffer(new Uint8Array(0)).ok, false);
  assert.equal(validateKeyRetailBuffer(new Uint8Array(100)).ok, false);
  const wrong540 = validateKeyRetailBuffer(new Uint8Array(540));
  assert.equal(wrong540.ok, false);
  assert.ok(wrong540.message.includes('540') && wrong540.message.includes('160'));

  const zeroKey = new Uint8Array(KEY_RETAIL_SIZE);
  assert.equal(validateKeyRetailBuffer(zeroKey).ok, true);
  const fakeKey = fakeStructuredKey();
  assert.equal(validateKeyRetailBuffer(fakeKey).ok, true);
  assert.equal(loadMasterKeys(fakeKey).data.magicBytesSize, 16);
  assert.equal(loadMasterKeys(fakeKey).tag.magicBytesSize, 16);

  // Bad magicBytesSize (>16) must be rejected.
  const badMagic = fakeKey.slice();
  badMagic[31] = 17;
  assert.equal(validateKeyRetailBuffer(badMagic).ok, false);

  /* ------------------------------- UID / BCC ------------------------------- */
  const uid = new Uint8Array([0x04, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
  const bcc = computeBcc(uid);
  // BCC0 = 0x88 ^ 04 ^ 11 ^ 22 = 0xBF ; BCC1 = 33 ^ 44 ^ 55 ^ 66 = 0x44
  assert.equal(bcc.bcc0, 0xbf);
  assert.equal(bcc.bcc1, 0x44);

  const generatedUid = generateUid();
  assert.equal(generatedUid.uid.length, 7);
  assert.equal(generatedUid.uid[0], 0x04);
  assert.equal(generatedUid.bcc0, 0x88 ^ generatedUid.uid[0] ^ generatedUid.uid[1] ^ generatedUid.uid[2]);
  assert.equal(generatedUid.bcc1, generatedUid.uid[3] ^ generatedUid.uid[4] ^ generatedUid.uid[5] ^ generatedUid.uid[6]);
  assert.notDeepEqual(generateUid().uid, generateUid().uid);

  /* ------------------------- plaintext / round trip ------------------------ */
  const head = 0x01000000;
  const tail = 0x03530902;
  for (const [label, key] of [
    ['zero-key', zeroKey],
    ['fake-structured-key', fakeKey],
  ] as const) {
    const uidFixed = new Uint8Array([0x04, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06]);
    const saltFixed = new Uint8Array(32).map((_, i) => i + 1);
    const built = buildPlainAmiibo({ head, tail, uid: uidFixed, salt: saltFixed });
    assert.equal(built.plain.length, NTAG215_SIZE);
    // tag offset 0x54..0x5B carries LE head/tail in plaintext
    assert.equal(readU32LE(built.plain, 0x54), head);
    assert.equal(readU32LE(built.plain, 0x58), tail);
    assert.equal(readU32LE(built.plain, 0x1dc), head);
    assert.equal(readU32LE(built.plain, 0x1e0), tail);

    const keys = loadMasterKeys(key);
    const tag = await packAmiibo(keys, built.plain);
    assert.equal(tag.length, NTAG215_SIZE);

    // Tag layout: UID0..2 | BCC0 | UID3..6 at 0x00..0x06, BCC1 at 0x08.
    assert.deepEqual([...tag.slice(0, 8)], [0x04, 0x01, 0x02, built.bcc0, 0x03, 0x04, 0x05, 0x06]);
    assert.equal(tag[8], built.bcc1);
    // Lock bytes
    assert.deepEqual([...tag.slice(0x208, 0x21c)], [
      0x01, 0x00, 0x0f, 0xbd, 0x00, 0x00, 0x00, 0x04, 0x5f, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);

    const parsed = parseAmiiboIdFromDump(tag);
    assert.deepEqual(parsed, { head: '01000000', tail: '03530902' });

    const unpacked = await unpackAmiibo(keys, tag);
    assert.equal(unpacked.valid, true, `${label}: HMAC verification must pass`);
    assert.equal(unpacked.plain[0x00], built.bcc1);
    assert.deepEqual([...unpacked.plain.slice(0x1d4, 0x1dc)], [0x04, 0x01, 0x02, built.bcc0, 0x03, 0x04, 0x05, 0x06]);
    // Plaintext fields survive; HMAC slots are regenerated into the standard plaintext positions.
    assert.deepEqual([...unpacked.plain.slice(0x000, 0x008)], [...built.plain.slice(0x000, 0x008)]);
    assert.deepEqual([...unpacked.plain.slice(0x028, 0x1b4)], [...built.plain.slice(0x028, 0x1b4)]);
    assert.deepEqual([...unpacked.plain.slice(0x1d4, 0x21c)], [...built.plain.slice(0x1d4, 0x21c)]);
    assert.deepEqual([...unpacked.plain.slice(0x008, 0x028)], [...tag.slice(0x080, 0x0a0)]);
    assert.deepEqual([...unpacked.plain.slice(0x1b4, 0x1d4)], [...tag.slice(0x034, 0x054)]);
    // Full-byte round trip: unpack -> pack reproduces the exact 540-byte dump.
    const repacked = await packAmiibo(keys, unpacked.plain);
    assert.deepEqual([...repacked], [...tag], `${label}: unpack -> pack must be byte-identical`);

    // Tampering any encrypted byte must fail verification.
    const tampered = tag.slice();
    tampered[0x100] ^= 0x01;
    const bad = await unpackAmiibo(keys, tampered);
    assert.equal(bad.valid, false, `${label}: tampered dump must be rejected`);
  }

  /* ---------------------- public generateAmiiboDump API -------------------- */
  const gen = await generateAmiiboDump({
    head,
    tail,
    variant: 0xaabbccdd,
    keyRetail: fakeKey,
    uid,
    salt: new Uint8Array(32).fill(7),
  });
  assert.equal(gen.bytes.length, 540);
  assert.equal(gen.uid, '04112233445566');
  assert.equal(gen.bcc0, 0xbf);
  assert.equal(gen.bcc1, 0x44);
  assert.equal(gen.variant, 'aabbccdd');
  assert.deepEqual(parseAmiiboIdFromDump(gen.bytes), { head: '01000000', tail: '03530902', variant: 'aabbccdd' });
  const check = await unpackAmiibo(loadMasterKeys(fakeKey), gen.bytes);
  assert.equal(check.valid, true);
  // Encrypted payload must not equal plaintext bytes
  assert.notDeepEqual([...gen.bytes.slice(0x0a0, 0x0a8)], [...buildPlainAmiibo({ head, tail, uid, salt: new Uint8Array(32).fill(7) }).plain.slice(0x0a0, 0x0a8)]);

  // Two default generations use fresh random UID + salt and must differ.
  const genA = await generateAmiiboDump({ head, tail, keyRetail: fakeKey });
  const genB = await generateAmiiboDump({ head, tail, keyRetail: fakeKey });
  assert.equal(genA.bytes[0], 0x04);
  assert.notEqual(genA.uid, genB.uid);
  assert.notDeepEqual([...genA.bytes], [...genB.bytes]);

  /* -------------------- secure-context guard (insecure LAN) ---------------- */
  assert.equal(getCryptoSupport().ok, true, 'Node has crypto.subtle and is treated as supported');
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { isSecureContext: false };
  const insecure = getCryptoSupport();
  assert.equal(insecure.ok, false);
  assert.ok(insecure.reason.includes('HTTPS') && insecure.reason.includes('localhost'));
  await assert.rejects(
    () => generateAmiiboDump({ head, tail, keyRetail: fakeKey }),
    AmiiboGeneratorUnavailableError,
  );
  if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else (globalThis as { window?: unknown }).window = originalWindow;
  assert.equal(getCryptoSupport().ok, true);

  console.log(
    'Keygen self-test passed: strict 160B validation, UID/BCC0/BCC1, pack/unpack round trip (zero + fake key), tamper rejection, variant ID parsing, secure-context guard.',
  );
}

main().catch((err) => {
  console.error('Keygen self-test failed:', err);
  process.exit(1);
});
