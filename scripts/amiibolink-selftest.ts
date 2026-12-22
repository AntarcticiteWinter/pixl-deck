/**
 * Headless self-test for the AmiiboLink read-write direct push protocol.
 * No real device or keys are needed: a simulated AmiiboLink device implements the firmware
 * state machine for both V1 (plaintext) and V2 (AES-128-ECB wrapped) framing.
 *
 *   npx esbuild scripts/amiibolink-selftest.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/amiibolink-selftest.mjs
 *   node node_modules/.cache/amiibolink-selftest.mjs
 */
import assert from 'node:assert/strict';
import { createDecipheriv, createCipheriv } from 'node:crypto';
import {
  AMIIBOLINK_CHUNK_LADDER,
  AMIIBOLINK_DUMP_SIZE,
  AMIIBOLINK_MODE,
  AMIIBOLINK_V2_KEY_PREFIX,
  AmiibolinkProtocolError,
  AmiibolinkTransportError,
  AmiibolinkWriter,
  buildLinkDataCommand,
  decodeV2Packet,
  decodeV2PacketWith,
  encodeV2Packet,
  formatDumpUid,
  pad16Zeros,
  parseLinkVersionReply,
  totalVersionReplyLengthV1,
} from '../src/services/ble/amiibolink';
import { dumpMatchesCard } from '../src/services/amiibo/dumpCache';

function makeFakeDump(): Uint8Array {
  const dump = new Uint8Array(AMIIBOLINK_DUMP_SIZE);
  for (let i = 0; i < dump.length; i += 1) dump[i] = i & 0xff;
  // UID bytes: [0]=0x04, etc.
  dump[0] = 0x04;
  dump[1] = 0xaa;
  dump[2] = 0xbb;
  dump[3] = 0xcc;
  dump[4] = 0xdd;
  dump[5] = 0xee;
  dump[6] = 0xff;
  // Plaintext Amiibo ID (0x54..): head 0x01000000, tail 0x03530902
  const view = new DataView(dump.buffer);
  view.setUint32(0x54, 0x01000000, true);
  view.setUint32(0x58, 0x03530902, true);
  view.setUint32(0x5c, 0, true);
  return dump;
}

/** Reference AES-128-ECB via Node's OpenSSL bindings (independent of our WebCrypto CBC trick). */
function nodeEcb(key1: number, key2: number, data: Uint8Array, decrypt: boolean): Uint8Array {
  const key = Buffer.concat([Buffer.from(AMIIBOLINK_V2_KEY_PREFIX), Buffer.from([key1, key2])]);
  const cipher = (decrypt ? createDecipheriv : createCipheriv)('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  return new Uint8Array(Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]));
}

class FakeAmiibolinkDevice {
  protocol: 1 | 2;
  maxWriteLen: number;
  mode = AMIIBOLINK_MODE.RANDOM;
  data = new Uint8Array(AMIIBOLINK_DUMP_SIZE);
  dataPos = 0;
  commitCount = 0;
  lastCommitted: Uint8Array | null = null;
  lastKey1 = 0x11;
  lastKey2 = 0x22;
  maxWriteSeen = 0;
  failedWrites = 0;
  firmware: string;

  constructor(protocol: 1 | 2, maxWriteLen = 512) {
    this.protocol = protocol;
    this.maxWriteLen = maxWriteLen;
    this.firmware = protocol === 1 ? '0.0.4' : '1.2.1.33';
  }

  private replyForSendCmd(plain: Uint8Array): Uint8Array {
    if (this.protocol === 1) return plain.slice();
    // Firmware send_cmd_v2: 36-byte link_data_t: header [k1,k2,16,plainLen] + 16B cipher + 16B zero padding.
    const packet = new Uint8Array(36);
    packet[0] = this.lastKey1;
    packet[1] = this.lastKey2;
    packet[2] = 16;
    packet[3] = plain.length;
    const padded = pad16Zeros(plain).slice(0, 16);
    packet.set(nodeEcb(this.lastKey1, this.lastKey2, padded, false), 4);
    return packet;
  }

  private async replyForSendData(plain: Uint8Array): Promise<Uint8Array> {
    if (this.protocol === 1) return plain.slice();
    // Firmware send_data_v2: encrypt a 32-byte zero-padded buffer, header data_len=32, de_data_len=plain.length.
    const payload = new Uint8Array(32);
    payload.set(plain.slice(0, 32), 0);
    const cipher = nodeEcb(this.lastKey1, this.lastKey2, payload, false);
    const packet = new Uint8Array(4 + cipher.length);
    packet[0] = this.lastKey1;
    packet[1] = this.lastKey2;
    packet[2] = cipher.length;
    packet[3] = plain.length;
    packet.set(cipher, 4);
    return packet;
  }

  async receive(raw: Uint8Array): Promise<Uint8Array> {
    if (raw.length > this.maxWriteLen) {
      this.failedWrites += 1;
      throw new Error(`GATT write rejected: ${raw.length}B > MTU limit ${this.maxWriteLen}B`);
    }
    this.maxWriteSeen = Math.max(this.maxWriteSeen, raw.length);
    let plain: Uint8Array;
    if (this.protocol === 2 && raw.length >= 16) {
      // Decrypt using the packet's own header keys (firmware also stores them as m_key1/m_key2).
      const key1 = raw[0];
      const key2 = raw[1];
      const cipherLen = raw[2];
      const plainLen = raw[3];
      if (cipherLen % 16 !== 0 || raw.length < 4 + cipherLen) throw new Error('bad v2 packet');
      const dec = nodeEcb(key1, key2, raw.slice(4, 4 + cipherLen), true);
      plain = dec.slice(0, plainLen);
      this.lastKey1 = key1;
      this.lastKey2 = key2;
    } else {
      plain = raw.slice();
    }
    const cmd = plain[0] | (plain[1] << 8);
    switch (cmd) {
      case 0xb2a2: {
        const fw = Buffer.from(this.firmware, 'ascii');
        // Real firmware: buff_put_u16(0xA2B2) writes the u16 little-endian => bytes `b2 a2`.
        const out = Buffer.concat([
          Buffer.from([0xb2, 0xa2, fw.length]),
          fw,
          Buffer.from([1, this.mode, 4, 1, 2, 3, 4, 0]),
        ]);
        return this.replyForSendData(new Uint8Array(out));
      }
      case 0xb1a1:
        this.mode = plain[2];
        return this.replyForSendCmd(Uint8Array.of(0xb1, 0xa1));
      case 0xb0a0:
        return this.replyForSendCmd(Uint8Array.of(0xb0, 0xa0));
      case 0xacac:
        this.dataPos = 0;
        return this.replyForSendCmd(Uint8Array.of(0xca, 0xca));
      case 0xabab:
        return this.replyForSendCmd(Uint8Array.of(0xba, 0xba));
      case 0xaadd: {
        assert.equal(plain[2], 0, 'data frame high length byte must be 0');
        const size = plain[3];
        const chunk = plain.slice(4, 4 + size);
        this.data.set(chunk, this.dataPos);
        this.dataPos += size;
        return this.replyForSendCmd(Uint8Array.of(0xaa, 0xdd));
      }
      case 0xbcbc:
        return this.replyForSendCmd(Uint8Array.of(0xcb, 0xcb));
      case 0xddcc:
        this.commitCount += 1;
        this.lastCommitted = this.data.slice();
        return this.replyForSendCmd(Uint8Array.of(0xdd, 0xcc));
      default:
        throw new Error(`unexpected AmiiboLink command 0x${cmd.toString(16)}`);
    }
  }
}

function makeExchange(dev: FakeAmiibolinkDevice): (packet: Uint8Array) => Promise<Uint8Array> {
  return async (packet: Uint8Array) => {
    try {
      return await dev.receive(packet);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('GATT write rejected')) throw new AmiibolinkTransportError(msg);
      throw err;
    }
  };
}

async function main(): Promise<void> {
  /* ---------------- frame builders ---------------- */
  const dataCmd = buildLinkDataCommand(new Uint8Array([1, 2, 3]), 7);
  assert.deepEqual([...dataCmd], [0xdd, 0xaa, 0x00, 3, 1, 2, 3, 0x00, 0x07]);
  assert.throws(() => buildLinkDataCommand(new Uint8Array(0), 0));
  assert.throws(() => buildLinkDataCommand(new Uint8Array(151), 0));
  assert.equal(formatDumpUid(makeFakeDump()), '04:aa:bb:cc:dd:ee:ff');

  /* ---------------- version reply parsing ---------------- */
  const fw = Buffer.from('0.0.4', 'ascii');
  // In-order echo (as documented in some revisions) ...
  const v1Reply = new Uint8Array(Buffer.concat([Buffer.from([0xa2, 0xb2, fw.length]), fw, Buffer.from([1, 3, 4, 1, 2, 3, 4, 0])]));
  assert.equal(totalVersionReplyLengthV1(v1Reply), v1Reply.length);
  const infoV1 = parseLinkVersionReply(v1Reply, 1);
  assert.deepEqual(infoV1, { protocol: 1, firmware: '0.0.4', mode: 3, deviceId: '01:02:03:04' });
  // ... and the swapped LE echo that real hardware (fw 1.2.1.x) actually sends.
  const v1ReplySwapped = new Uint8Array(Buffer.concat([Buffer.from([0xb2, 0xa2, fw.length]), fw, Buffer.from([1, 3, 4, 1, 2, 3, 4, 0])]));
  assert.equal(totalVersionReplyLengthV1(v1ReplySwapped), v1ReplySwapped.length);
  assert.equal(parseLinkVersionReply(v1ReplySwapped, 1).firmware, '0.0.4');

  /* ---------------- real-device regression vectors (user fw 1.2.1.33, 2026-12-22) ---------------- */
  // Captured V2 reply to the a2 b2 probe in "V2(最新版本)" mode: 36B link_data_t.
  {
    const hex =
      '00 00 20 13 5e 5f 46 ee e9 00 02 c0 4a 9d 0a 5e 89 1e cf b0 7c f8 73 c8 af 81 9f 28 29 92 dd 68 eb e5 9f 86';
    const raw = new Uint8Array(hex.split(' ').map((h) => parseInt(h, 16)));
    assert.equal(raw.length, 36);
    assert.deepEqual([...raw.slice(0, 4)], [0x00, 0x00, 0x20, 0x13]);
    const plain = await decodeV2PacketWith(raw, 'header');
    assert.deepEqual([...plain.slice(0, 2)], [0xb2, 0xa2], 'real fw replies with swapped LE echo magic');
    const info = parseLinkVersionReply(plain, 2);
    assert.equal(info.protocol, 2);
    assert.equal(info.firmware, '1.2.1.33');
  }

  /* ---------------- V2 crypto: WebCrypto CBC-per-block == OpenSSL AES-ECB ---------------- */
  const plainProbe = Uint8Array.of(0xa1, 0xb1, AMIIBOLINK_MODE.READ_WRITE);
  const packet = await encodeV2Packet(plainProbe, 0x12, 0x34);
  assert.equal(packet[0], 0x12);
  assert.equal(packet[1], 0x34);
  assert.equal(packet[2], 16);
  assert.equal(packet[3], plainProbe.length);
  assert.equal(packet.length, 4 + 16);
  const refDec = nodeEcb(0x12, 0x34, packet.slice(4), true);
  assert.deepEqual([...refDec.slice(0, plainProbe.length)], [...plainProbe]);
  assert.deepEqual([...refDec.slice(plainProbe.length)], new Array(16 - plainProbe.length).fill(0));
  assert.deepEqual([...(await decodeV2Packet(packet))], [...plainProbe]);

  // Multi-block plaintext (>16B): header cipherLen=32, round trip via decode.
  const longPlain = new Uint8Array(23).map((_, i) => i + 1);
  const longPacket = await encodeV2Packet(longPlain, 0x56, 0x78);
  assert.equal(longPacket[2], 32);
  assert.equal(longPacket[3], longPlain.length);
  assert.deepEqual([...(await decodeV2Packet(longPacket))], [...longPlain]);

  // Node-encrypted command reply (header data_len=16 inside 36-byte struct) decrypts correctly.
  const cmdPlain = Uint8Array.of(0xaa, 0xdd);
  const cmdReply = new Uint8Array(36);
  cmdReply[0] = 0x56;
  cmdReply[1] = 0x78;
  cmdReply[2] = 16;
  cmdReply[3] = 2;
  cmdReply.set(nodeEcb(0x56, 0x78, pad16Zeros(cmdPlain).slice(0, 16), false), 4);
  assert.deepEqual([...(await decodeV2Packet(cmdReply))], [...cmdPlain]);

  await assert.rejects(() => decodeV2Packet(Uint8Array.of(1, 2, 3)), AmiibolinkProtocolError);

  /* ---------------- simulated device: V1 full push ---------------- */
  const dump = makeFakeDump();
  {
    const dev = new FakeAmiibolinkDevice(1);
    const writer = new AmiibolinkWriter(makeExchange(dev));
    const info = await writer.detect();
    assert.equal(info.protocol, 1);
    assert.equal(info.firmware, '0.0.4');
    const progress: number[] = [];
    const res = await writer.writeDump(dump, (sent) => progress.push(sent));
    assert.equal(res.chunkSize, 150);
    assert.equal(res.chunks, 4); // 150 + 150 + 150 + 90
    assert.equal(res.uid, '04:aa:bb:cc:dd:ee:ff');
    assert.deepEqual(progress, [150, 300, 450, 540]);
    assert.equal(dev.mode, AMIIBOLINK_MODE.READ_WRITE);
    assert.equal(dev.commitCount, 1);
    assert.deepEqual([...(dev.lastCommitted ?? [])], [...dump]);
    assert.equal(dev.maxWriteSeen, 156); // 4 header + 150 data + 2 seq
  }

  /* ---------------- simulated device: V2 full push ---------------- */
  {
    const dev = new FakeAmiibolinkDevice(2);
    const writer = new AmiibolinkWriter(makeExchange(dev));
    const info = await writer.detect();
    assert.equal(info.protocol, 2);
    assert.equal(info.firmware, '1.2.1.33');
    const res = await writer.writeDump(dump);
    assert.equal(res.chunks, 4);
    assert.equal(dev.mode, AMIIBOLINK_MODE.READ_WRITE);
    assert.equal(dev.commitCount, 1);
    assert.deepEqual([...(dev.lastCommitted ?? [])], [...dump]);
  }

  /* ---------------- GATT MTU fallback ladder ---------------- */
  {
    // V1 with write limit 30B: 150..36 chunks exceed it; 20B chunk (26B frame) fits.
    const dev = new FakeAmiibolinkDevice(1, 30);
    const writer = new AmiibolinkWriter(makeExchange(dev));
    await writer.detect();
    const res = await writer.writeDump(dump);
    assert.equal(res.chunkSize, 20);
    assert.equal(res.chunks, Math.ceil(540 / 20));
    assert.equal(dev.commitCount, 1);
    assert.deepEqual([...(dev.lastCommitted ?? [])], [...dump]);
    assert.ok(dev.failedWrites > 0, 'larger attempts must have been rejected');
    assert.equal(dev.maxWriteSeen, 26);
    assert.ok((AMIIBOLINK_CHUNK_LADDER as readonly number[]).includes(res.chunkSize));
  }
  {
    // V2 with write limit 40B: 20B data plaintext -> 26B -> 32B cipher + 4 header = 36B fits.
    const dev = new FakeAmiibolinkDevice(2, 40);
    const writer = new AmiibolinkWriter(makeExchange(dev));
    await writer.detect();
    const res = await writer.writeDump(dump);
    assert.equal(res.chunkSize, 20);
    assert.equal(dev.commitCount, 1);
    assert.deepEqual([...(dev.lastCommitted ?? [])], [...dump]);
    assert.equal(dev.maxWriteSeen, 36);
  }

  /* ---------------- invalid dump / protocol errors ---------------- */
  {
    const dev = new FakeAmiibolinkDevice(1);
    const writer = new AmiibolinkWriter(makeExchange(dev));
    await writer.detect();
    await assert.rejects(() => writer.writeDump(new Uint8Array(532)), /540/);
    assert.equal(dev.commitCount, 0, 'invalid dump must never be sent');
  }

  /* ---------------- dump ID matching helper ---------------- */
  assert.equal(dumpMatchesCard(dump, '01000000_03530902'), true);
  assert.equal(dumpMatchesCard(dump, '01000000_03530902_00000001'), false);
  assert.equal(dumpMatchesCard(dump, '01000000_03530903'), false);
  assert.equal(dumpMatchesCard(new Uint8Array(532), '01000000_03530902'), false);

  console.log(
    'AmiiboLink self-test passed: V1/V2 framing, AES-ECB compatibility (WebCrypto vs OpenSSL), version parsing, ' +
      'full 540B push state machine, MTU fallback ladder, invalid dump rejection, ID matching.',
  );
}

main().catch((err) => {
  console.error('AmiiboLink self-test failed:', err);
  process.exit(1);
});
