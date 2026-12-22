import type { Amiibo } from '../types';
import { applyCustomItems, catalogState } from './catalog';
import {
  putCustomAmiibo,
  putCustomAmiibos,
  deleteCustomAmiibo,
} from '../services/db';
import {
  buildCustomAmiibo,
  parseCustomCardsJson,
  serializeCustomCards,
  type CustomCardInput,
} from '../services/amiibo/custom';

export function getCustomCards(): Amiibo[] {
  return catalogState.custom;
}

export function findCatalogCard(key: string): Amiibo | null {
  return catalogState.items.find((item) => item.key === key) ?? null;
}

export async function addCustomCard(input: CustomCardInput): Promise<Amiibo> {
  const card = buildCustomAmiibo(input);
  await putCustomAmiibo(card);
  const rest = catalogState.custom.filter((item) => item.key !== card.key);
  applyCustomItems([...rest, card]);
  return card;
}

/** Only called from an explicit single-card delete action in the custom cards modal. */
export async function removeCustomCard(key: string): Promise<void> {
  await deleteCustomAmiibo(key);
  applyCustomItems(catalogState.custom.filter((item) => item.key !== key));
}

export interface ImportCustomResult {
  added: number;
  updated: number;
  invalid: number;
  duplicates: number;
  total: number;
}

export async function importCustomCardsJson(text: string): Promise<ImportCustomResult> {
  const parsed = parseCustomCardsJson(text);
  const existingKeys = new Set(catalogState.custom.map((item) => item.key));
  let added = 0;
  let updated = 0;
  for (const card of parsed.records) {
    if (existingKeys.has(card.key)) updated += 1;
    else added += 1;
  }
  await putCustomAmiibos(parsed.records);
  const map = new Map(catalogState.custom.map((item) => [item.key, item]));
  for (const card of parsed.records) map.set(card.key, card);
  applyCustomItems([...map.values()]);
  return {
    added,
    updated,
    invalid: parsed.invalid,
    duplicates: parsed.duplicates,
    total: parsed.records.length,
  };
}

export function exportCustomCardsJson(): string {
  return serializeCustomCards(catalogState.custom);
}
