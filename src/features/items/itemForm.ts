import type { Item, ItemInput } from '../../api/contracts';

export interface ItemDraft {
  name: string;
  categoryId: string;
  status: ItemInput['status'];
  startDate: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  amount: string;
  limit: string;
  memo: string;
}

export function itemDraft(item?: Item): ItemDraft {
  return {
    name: item?.name ?? '',
    categoryId: item ? String(item.categoryId) : '',
    status: item?.status ?? 'pending',
    startDate: item?.startDate ?? '',
    ownerName: item?.ownerName ?? '',
    ownerEmail: item?.ownerEmail ?? '',
    ownerPhone: item?.ownerPhone ?? '',
    amount: String(item?.amount ?? 0),
    limit: String(item?.limit ?? 1),
    memo: item?.memo ?? '',
  };
}

export function draftInput(draft: ItemDraft): ItemInput {
  const numeric = (value: string) => (value.trim() ? Number(value) : NaN);
  return {
    ...draft,
    categoryId: numeric(draft.categoryId),
    amount: numeric(draft.amount),
    limit: numeric(draft.limit),
    startDate: draft.startDate || null,
  };
}

export function draftChanged(left: ItemDraft, right: ItemDraft): boolean {
  return (Object.keys(left) as (keyof ItemDraft)[]).some(
    (key) => left[key] !== right[key]
  );
}

/** A list return location must be this list, including its optional search. */
export function itemListReturn(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.includes('\\') ||
    value.includes('#') ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    })
  )
    return '/items';
  return value === '/items' || value.startsWith('/items?') ? value : '/items';
}
