import {
  MAX_PRODUCT_IMAGES,
  PRODUCT_IMAGE_LIMIT_MESSAGE,
} from '../../shared/productSchema';
import type { ProductImageRole } from '../types/nikzorah';

export interface ProductMediaImageLike {
  id: string;
  url: string;
  role: ProductImageRole;
  hash?: string;
}

export interface BatchSlotAllocation {
  acceptedCount: number;
  rejectedCount: number;
  remainingSlotsBefore: number;
  totalPlannedAfter: number;
  limitReached: boolean;
  errorMessage: string | null;
}

/**
 * Computes how many newly selected images can still fit into a product's
 * 50-image capacity, counting both already-saved/uploaded images and
 * currently queued/in-flight image uploads together.
 */
export function allocateImageBatchSlots(
  currentSavedCount: number,
  inFlightImageCount: number,
  requestedFilesCount: number,
  maxImages: number = MAX_PRODUCT_IMAGES
): BatchSlotAllocation {
  const safeSaved = Math.max(0, Math.floor(currentSavedCount));
  const safeInFlight = Math.max(0, Math.floor(inFlightImageCount));
  const safeRequested = Math.max(0, Math.floor(requestedFilesCount));
  const occupied = safeSaved + safeInFlight;
  const remainingSlotsBefore = Math.max(0, maxImages - occupied);
  const acceptedCount = Math.min(safeRequested, remainingSlotsBefore);
  const rejectedCount = Math.max(0, safeRequested - acceptedCount);
  const totalPlannedAfter = Math.min(maxImages, occupied + acceptedCount);
  const limitReached = totalPlannedAfter >= maxImages;
  const errorMessage =
    rejectedCount > 0 || (safeRequested > 0 && remainingSlotsBefore === 0)
      ? PRODUCT_IMAGE_LIMIT_MESSAGE
      : null;

  return {
    acceptedCount,
    rejectedCount,
    remainingSlotsBefore,
    totalPlannedAfter,
    limitReached,
    errorMessage,
  };
}

/**
 * Formats the Admin UI image counter cleanly (e.g. "12 / 50 Images Added").
 */
export function formatProductImageCounter(
  count: number,
  maxImages: number = MAX_PRODUCT_IMAGES
): string {
  const clamped = Math.max(0, Math.min(maxImages, Math.floor(count)));
  return `${clamped} / ${maxImages} Images Added`;
}

/**
 * Appends a newly uploaded image while enforcing the 50-image cap,
 * SHA-256 deduplication, and automatic cover initialization.
 */
export function appendProductImageSafely<T extends ProductMediaImageLike>(
  prev: T[],
  nextItem: Omit<T, 'role'> & { role?: ProductImageRole },
  maxImages: number = MAX_PRODUCT_IMAGES
): { items: T[]; duplicated: boolean; limitReached: boolean } {
  if (nextItem.hash && prev.some((m) => m.hash && m.hash === nextItem.hash)) {
    return { items: prev, duplicated: true, limitReached: false };
  }
  if (prev.length >= maxImages) {
    return { items: prev, duplicated: false, limitReached: true };
  }
  const hasMain = prev.some((m) => m.role === 'Main Product Image');
  const assignedRole: ProductImageRole = hasMain
    ? nextItem.role && nextItem.role !== 'Main Product Image'
      ? nextItem.role
      : 'Other Images'
    : 'Main Product Image';

  const appended = {
    ...nextItem,
    role: assignedRole,
  } as T;

  return {
    items: [...prev, appended],
    duplicated: false,
    limitReached: false,
  };
}

/**
 * Selects a specific image as the Main Cover Image (placed at index 0)
 * while demoting any previous 'Main Product Image' to 'Other Images' and
 * preserving the relative order of all remaining photos.
 */
export function setCoverProductImage<T extends Pick<ProductMediaImageLike, 'id' | 'role'>>(
  items: T[],
  targetId: string
): T[] {
  const chosen = items.find((item) => item.id === targetId);
  if (!chosen) return items;
  const others = items
    .filter((item) => item.id !== targetId)
    .map((item) =>
      item.role === 'Main Product Image'
        ? { ...item, role: 'Other Images' as ProductImageRole }
        : item
    );
  return [{ ...chosen, role: 'Main Product Image' as ProductImageRole }, ...others];
}

/**
 * Moves an image one step earlier or later in the gallery order.
 * If an image moves into index 0, it becomes the cover ('Main Product Image')
 * and the displaced index-0 item becomes 'Other Images' so cover & index 0 always match.
 */
export function moveProductImage<T extends Pick<ProductMediaImageLike, 'id' | 'role'>>(
  items: T[],
  targetId: string,
  direction: 'prev' | 'next'
): T[] {
  const index = items.findIndex((item) => item.id === targetId);
  if (index === -1) return items;
  const swapWith = direction === 'prev' ? index - 1 : index + 1;
  if (swapWith < 0 || swapWith >= items.length) return items;

  const next = items.map((item) => ({ ...item }));
  const temp = next[index];
  next[index] = next[swapWith];
  next[swapWith] = temp;

  if (index === 0 || swapWith === 0) {
    return next.map((item, idx) => {
      if (idx === 0) {
        return { ...item, role: 'Main Product Image' as ProductImageRole };
      }
      if (item.role === 'Main Product Image') {
        return { ...item, role: 'Other Images' as ProductImageRole };
      }
      return item;
    });
  }
  return next;
}

/**
 * Updates an image's role; choosing 'Main Product Image' promotes it to index 0 as cover.
 */
export function updateProductImageRole<T extends Pick<ProductMediaImageLike, 'id' | 'role'>>(
  items: T[],
  targetId: string,
  nextRole: ProductImageRole
): T[] {
  if (nextRole === 'Main Product Image') {
    return setCoverProductImage(items, targetId);
  }
  return items.map((item) => (item.id === targetId ? { ...item, role: nextRole } : item));
}

/**
 * Removes an image before saving and ensures a valid cover image remains at index 0.
 */
export function removeProductImage<T extends Pick<ProductMediaImageLike, 'id' | 'role'>>(
  items: T[],
  targetId: string
): T[] {
  const remaining = items.filter((item) => item.id !== targetId);
  if (remaining.length > 0 && !remaining.some((item) => item.role === 'Main Product Image')) {
    return remaining.map((item, idx) =>
      idx === 0 ? { ...item, role: 'Main Product Image' as ProductImageRole } : item
    );
  }
  return remaining;
}

/**
 * Normalizes loaded or edited images so the selected cover image stays at index 0
 * and every subsequent image preserves its exact relative order.
 */
export function normalizeOrderedProductImages<T extends Pick<ProductMediaImageLike, 'id' | 'role'>>(
  items: T[]
): T[] {
  if (items.length <= 1) return items;
  const firstMainIdx = items.findIndex((m) => m.role === 'Main Product Image');
  if (firstMainIdx === -1) {
    return items;
  }
  const cover = items[firstMainIdx];
  const rest = items
    .filter((_, idx) => idx !== firstMainIdx)
    .map((item) =>
      item.role === 'Main Product Image'
        ? { ...item, role: 'Other Images' as ProductImageRole }
        : item
    );
  return [cover, ...rest];
}
