import type { CategoryDTO, ResourceDTO } from '../shared/types';

export interface OfflineSnapshot {
  savedAt: string;
  resources: ResourceDTO[];
  favouriteResources?: ResourceDTO[];
  totalResources?: number;
  categories: CategoryDTO[];
}

function keyFor(uid: string): string {
  return `folio_offline_cache_${uid}`;
}

export function saveOfflineSnapshot(
  uid: string,
  resources: ResourceDTO[],
  categories: CategoryDTO[],
  extra?: { favouriteResources?: ResourceDTO[]; totalResources?: number }
) {
  try {
    const snapshot: OfflineSnapshot = {
      savedAt: new Date().toISOString(),
      resources,
      favouriteResources: extra?.favouriteResources,
      totalResources: extra?.totalResources,
      categories,
    };
    localStorage.setItem(keyFor(uid), JSON.stringify(snapshot));
  } catch {
    // Storage quota full or unavailable - ignore silently
  }
}

export function loadOfflineSnapshot(uid: string): OfflineSnapshot | null {
  try {
    const raw = localStorage.getItem(keyFor(uid));
    if (!raw) return null;
    return JSON.parse(raw) as OfflineSnapshot;
  } catch {
    return null;
  }
}

export function clearOfflineSnapshot(uid?: string) {
  try {
    if (uid) {
      localStorage.removeItem(keyFor(uid));
      return;
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('folio_offline_cache_')) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}
