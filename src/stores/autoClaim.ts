import { reactive } from 'vue';

/**
 * One-shot auto-claim: a card modal asked for this card's 540B dump to be read from the
 * device (`Fixed/<key>.bin`) the next time the file-transfer channel connects. Reading
 * device storage requires the Pixl.js "文件传输" app (the AmiiboLink app only exposes a
 * write-only slot), so the claim is armed here and executed by the device store right
 * after a successful connect + inventory scan.
 */
export const autoClaimState = reactive({
  pendingKey: null as string | null,
});

export function armAutoClaim(key: string): void {
  autoClaimState.pendingKey = key;
}

export function consumeAutoClaim(): string | null {
  const key = autoClaimState.pendingKey;
  autoClaimState.pendingKey = null;
  return key;
}
