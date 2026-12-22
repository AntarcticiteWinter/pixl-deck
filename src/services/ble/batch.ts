/**
 * Batch generation + write pipeline for ${DRIVE}/Fixed/<key>.bin.
 *
 * Pure logic (no Vue / store dependency) so it can be exercised by the headless self-test.
 * Every card goes through the same hard anti-overwrite path as single uploads:
 *   0x16 case-insensitive existence check -> SKIP (never overwrite)
 *   -> local NTAG215 signing with the user-supplied 160B key
 *   -> uploadFixedBin (0x12/0x15/0x13 + 0x16 size verify + optional 0x1A)
 * and the whole run is expected to be executed inside the device store's SerialMutex.
 */
import type { BindingRecord } from '../../types';
import type { DeviceAdapter } from './types';
import { checkFixedFileExists, FileExistsError, uploadFixedBin } from './library';
import { generateAmiiboDump } from '../amiibo/keyGenerator';
import { hexToUint32, parseAmiiboKey } from '../amiibo/normalize';

/** Conservative flash usage per card: one 4 KB cluster even though a dump is only 540 bytes. */
export const FIXED_CLUSTER_BYTES = 4096;
/** Keep at least 128 KB free for _temp_spin.bin (540B) and filesystem overhead. */
export const RESERVED_FREE_BYTES = 128 * 1024;

export type BatchItemStatus = 'pending' | 'written' | 'skipped-exists' | 'skipped-v3' | 'failed' | 'not-run';

export interface BatchCardInput {
  key: string;
  name: string;
  variant?: string;
}

export interface BatchItemResult extends BatchCardInput {
  status: BatchItemStatus;
  message?: string;
  size?: number;
  metaWarning?: string;
}

export interface SpaceAssessment {
  count: number;
  neededBytes: number;
  freeBytes: number;
  reservedBytes: number;
  usableBytes: number;
  ok: boolean;
  shortfallBytes: number;
}

export interface BatchPlanInput {
  cards: BatchCardInput[];
  skipV3: boolean;
  /** Keys known to be already bound (local bindings / verified presence) — excluded from the estimate. */
  knownBoundKeys?: Iterable<string>;
  freeBytes: number;
}

export interface BatchPlan {
  planned: BatchCardInput[];
  skippedV3: BatchCardInput[];
  skippedKnownBound: BatchCardInput[];
  space: SpaceAssessment;
  ok: boolean;
  error?: string;
}

export function toBatchInput(card: Pick<BatchCardInput, 'key' | 'name' | 'variant'>): BatchCardInput {
  return {
    key: card.key,
    name: card.name,
    ...(card.variant ? { variant: card.variant } : {}),
  };
}

export function formatKb(bytes: number): string {
  const kb = Math.max(0, bytes) / 1024;
  return `${Number.isInteger(kb) ? kb : kb.toFixed(1)} KB`;
}

export function estimateFixedBytes(count: number): number {
  return Math.max(0, Math.floor(count)) * FIXED_CLUSTER_BYTES;
}

/** Space pre-check: free_bytes from 0x10 minus 128 KB reserved, compared against 4 KB per card. */
export function assessBatchSpace(toBeWrittenCount: number, freeBytes: number): SpaceAssessment {
  const count = Math.max(0, Math.floor(toBeWrittenCount));
  const neededBytes = estimateFixedBytes(count);
  const free = Math.max(0, Math.floor(Number.isFinite(freeBytes) ? freeBytes : 0));
  const usableBytes = Math.max(0, free - RESERVED_FREE_BYTES);
  const ok = neededBytes <= usableBytes;
  return {
    count,
    neededBytes,
    freeBytes: free,
    reservedBytes: RESERVED_FREE_BYTES,
    usableBytes,
    ok,
    shortfallBytes: ok ? 0 : neededBytes - usableBytes,
  };
}

/**
 * Builds the batch plan shown in the modal and enforced before the run starts.
 * Returns `ok: false` + a human-readable `error` when the 4 KB-cluster estimate exceeds
 * free space (after reserving 128 KB) — callers must NOT start the batch in that case.
 */
export function planBatchWrite(input: BatchPlanInput): BatchPlan {
  const known = new Set(input.knownBoundKeys ?? []);
  const planned: BatchCardInput[] = [];
  const skippedV3: BatchCardInput[] = [];
  const skippedKnownBound: BatchCardInput[] = [];
  for (const card of input.cards) {
    if (input.skipV3 && card.variant) {
      skippedV3.push(card);
      continue;
    }
    if (known.has(card.key)) {
      skippedKnownBound.push(card);
      continue;
    }
    planned.push(card);
  }
  const space = assessBatchSpace(planned.length, input.freeBytes);
  if (!space.ok) {
    return {
      planned,
      skippedV3,
      skippedKnownBound,
      space,
      ok: false,
      error:
        `设备剩余空间不足：待写入 ${planned.length} 张 × 4 KB = ${formatKb(space.neededBytes)}，` +
        `可用 ${formatKb(space.usableBytes)}（已为 _temp_spin.bin 与文件系统预留 ${formatKb(space.reservedBytes)}；设备剩余 ${formatKb(space.freeBytes)}）。` +
        `还差 ${formatKb(space.shortfallBytes)}，请减少勾选或换选单个系列。`,
    };
  }
  return { planned, skippedV3, skippedKnownBound, space, ok: true };
}

export interface BatchRunOptions {
  keyRetail: Uint8Array;
  skipV3: boolean;
  /** Checked BEFORE each card starts. The current card always finishes (incl. 0x13 close) before stopping. */
  shouldStop?: () => boolean;
  onStartItem?: (card: BatchCardInput, index: number, total: number) => void;
  onItemDone?: (result: BatchItemResult, index: number, total: number) => void;
  onChunkProgress?: (written: number, total: number) => void;
  /** Called after a card's 540B dump was generated and successfully written (for local cache). */
  onCardDumpReady?: (key: string, bytes: Uint8Array) => void | Promise<void>;
  onWritten?: (result: BatchItemResult, binding: BindingRecord) => void | Promise<void>;
}

export interface BatchRunResult {
  items: BatchItemResult[];
  total: number;
  written: number;
  skippedExists: number;
  skippedV3: number;
  skipped: number;
  failed: number;
  remaining: number;
  /** User requested a safe stop; remaining cards were not started. */
  stopped: boolean;
  /** An error interrupted the batch; remaining cards were not started. */
  aborted: boolean;
  abortMessage?: string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runBatchFixedWrite(
  adapter: DeviceAdapter,
  driveLabel: string,
  cards: BatchCardInput[],
  options: BatchRunOptions,
): Promise<BatchRunResult> {
  const items: BatchItemResult[] = cards.map((card) => ({ ...card, status: 'pending' as BatchItemStatus }));
  const total = items.length;
  let stopped = false;
  let aborted = false;
  let abortMessage: string | undefined;

  for (let index = 0; index < total; index += 1) {
    const item = items[index];
    const card = cards[index];

    if (aborted) {
      item.status = 'not-run';
      item.message = '批量已中止，未执行';
      continue;
    }
    if (stopped) {
      item.status = 'not-run';
      item.message = '用户已安全停止，未执行';
      continue;
    }
    // Safe stop: only checked between cards so the in-flight card completes and closes its handle.
    if (options.shouldStop?.()) {
      stopped = true;
      item.status = 'not-run';
      item.message = '用户已安全停止，未执行';
      continue;
    }
    if (options.skipV3 && card.variant) {
      item.status = 'skipped-v3';
      item.message = '含 variant 的 V3 卡片已按选项跳过（建议实机先测单张）';
      options.onItemDone?.(item, index, total);
      continue;
    }

    options.onStartItem?.(card, index, total);
    try {
      const parsed = parseAmiiboKey(card.key);
      if (!parsed || parsed.key !== card.key) throw new Error(`非法 amiibo 主键：${card.key}`);

      // Fresh case-insensitive 0x16 check before any generation or write instruction.
      const presence = await checkFixedFileExists(adapter, driveLabel, card.key);
      if (presence.listed && presence.exists) {
        item.status = 'skipped-exists';
        item.size = presence.entry?.size;
        item.message = `设备已存在 ${presence.entry?.name ?? `${card.key}.bin`}，已禁止覆盖`;
        options.onItemDone?.(item, index, total);
        continue;
      }

      const generated = await generateAmiiboDump({
        head: hexToUint32(parsed.head),
        tail: hexToUint32(parsed.tail),
        ...(parsed.variant ? { variant: hexToUint32(parsed.variant) } : {}),
        keyRetail: options.keyRetail,
      });

      // uploadFixedBin performs its own fresh existence check (0x16), writes, closes (0x13),
      // verifies size (0x16) and tries 0x1A metadata.
      const result = await uploadFixedBin(adapter, driveLabel, card.key, generated.bytes, {
        ...(options.onChunkProgress ? { onProgress: options.onChunkProgress } : {}),
      });
      item.status = 'written';
      item.size = result.binding.size;
      if (result.metaWarning) item.metaWarning = result.metaWarning;
      await options.onCardDumpReady?.(card.key, generated.bytes);
      await options.onWritten?.(item, result.binding);
    } catch (err) {
      if (err instanceof FileExistsError) {
        // Race with an existing file: still a skip, never a failure/overwrite.
        item.status = 'skipped-exists';
        item.size = err.existingSize;
        item.message = err.message;
      } else {
        item.status = 'failed';
        item.message = errorText(err);
        aborted = true;
        abortMessage = item.message;
      }
    }
    options.onItemDone?.(item, index, total);
  }

  const written = items.filter((i) => i.status === 'written').length;
  const skippedExists = items.filter((i) => i.status === 'skipped-exists').length;
  const skippedV3 = items.filter((i) => i.status === 'skipped-v3').length;
  const failed = items.filter((i) => i.status === 'failed').length;
  const remaining = items.filter((i) => i.status === 'pending' || i.status === 'not-run').length;

  return {
    items,
    total,
    written,
    skippedExists,
    skippedV3,
    skipped: skippedExists + skippedV3,
    failed,
    remaining,
    stopped,
    aborted,
    ...(abortMessage ? { abortMessage } : {}),
  };
}
