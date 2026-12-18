import { getSupabaseClient } from './supabase';
import type {
  AIDiscoverResponseDTO,
  AIProviderId,
  AISettingsDTO,
  AIUsageDTO,
  AttachmentDTO,
  CategoryDTO,
  ExtractedMetadataDTO,
  OverviewDTO,
  ResourceDTO,
  ResourceType,
  StorageConfigDTO,
  ThemePreference,
  UserProfileDTO,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const supabase = await getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new ApiError('Please sign in to continue.', 401);
  }

  return {
    Authorization: `Bearer ${session.access_token}`,
  };
}

const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    requireOnline?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const isMutation = method !== 'GET';
  if ((options.requireOnline ?? isMutation) && typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiError(
      'You are currently offline. Changes cannot be saved until your connection returns.',
      0,
      'OFFLINE'
    );
  }

  const headers = await getAuthHeaders();
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      signal: controller.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError('The request timed out. Please check your connection and try again.', 408, 'TIMEOUT');
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'Could not reach the server. Please check your internet connection and try again.',
      0,
      'NETWORK'
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new ApiError(payload.error || `Request failed (${res.status})`, res.status, payload.code);
  }

  return (await res.json()) as T;
}

export const api = {
  getOverview: () => request<OverviewDTO>('/api/overview'),
  getCategories: async () => (await request<{ categories: CategoryDTO[] }>('/api/categories')).categories,

  getProfile: () => request<UserProfileDTO>('/api/me'),
  updateProfile: (data: { displayName?: string; themePreference?: ThemePreference }) =>
    request<UserProfileDTO>('/api/me', { method: 'PATCH', body: data }),
  deleteAccount: () => request<{ deleted: boolean }>('/api/me', { method: 'DELETE' }),

  listCategories: () => request<{ categories: CategoryDTO[] }>('/api/categories'),
  createCategory: (data: { name: string; description?: string | null }) =>
    request<CategoryDTO>('/api/categories', { method: 'POST', body: data }),
  updateCategory: (id: number, data: { name?: string; description?: string | null }) =>
    request<CategoryDTO>(`/api/categories/${id}`, { method: 'PATCH', body: data }),
  deleteCategory: (id: number) =>
    request<{ deleted: boolean }>(`/api/categories/${id}`, { method: 'DELETE' }),

  listTags: () => request<{ tags: { id: number; name: string }[] }>('/api/tags'),

  getResource: (id: number) => request<ResourceDTO>(`/api/resources/${id}`),

  listResources: (
    params?: {
      q?: string;
      categoryId?: number;
      resourceType?: ResourceType;
      favourite?: boolean;
      sort?: 'newest' | 'oldest' | 'alpha';
      limit?: number;
      offset?: number;
    },
    options?: { signal?: AbortSignal }
  ) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.categoryId) sp.set('categoryId', String(params.categoryId));
    if (params?.resourceType) sp.set('resourceType', params.resourceType);
    if (params?.favourite) sp.set('favourite', 'true');
    if (params?.sort) sp.set('sort', params.sort);
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.offset) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request<{ items: ResourceDTO[]; total: number }>(`/api/resources${qs ? `?${qs}` : ''}`, {
      signal: options?.signal,
    });
  },

  checkDuplicateUrl: (url: string, excludeId?: number) => {
    const sp = new URLSearchParams({ url });
    if (excludeId) sp.set('excludeId', String(excludeId));
    return request<{ duplicate: { id: number; title: string; createdAt: string } | null }>(
      `/api/resources/check-duplicate?${sp.toString()}`
    );
  },

  createResource: (data: {
    url: string;
    relatedUrl?: string;
    title: string;
    description: string;
    resourceType: ResourceType;
    personalNotes: string;
    isFavourite: boolean;
    categoryIds: number[];
    tags: string[];
    metadata?: Record<string, unknown>;
  }) => request<ResourceDTO>('/api/resources', { method: 'POST', body: data }),

  updateResource: (
    id: number,
    data: Partial<{
      url: string;
      relatedUrl: string;
      title: string;
      description: string;
      resourceType: ResourceType;
      personalNotes: string;
      isFavourite: boolean;
      categoryIds: number[];
      tags: string[];
      metadata: Record<string, unknown>;
    }>
  ) => request<ResourceDTO>(`/api/resources/${id}`, { method: 'PATCH', body: data }),

  deleteResource: (id: number) =>
    request<{ deleted: boolean }>(`/api/resources/${id}`, { method: 'DELETE' }),

  getStorageConfig: () => request<StorageConfigDTO>('/api/storage/config'),

  listAttachments: (resourceId: number) =>
    request<{ attachments: AttachmentDTO[] }>(`/api/resources/${resourceId}/attachments`),

  uploadAttachment: async (
    resourceId: number,
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<AttachmentDTO> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new ApiError(
        'You are currently offline. Files cannot be uploaded until your connection returns.',
        0,
        'OFFLINE'
      );
    }

    const headers = await getAuthHeaders();

    return new Promise<AttachmentDTO>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('file', file, file.name);

      xhr.open('POST', `/api/resources/${resourceId}/attachments`, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Authorization', headers.Authorization);
      xhr.timeout = 120_000;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
          onProgress(pct);
        }
      };

      xhr.onload = () => {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve(payload as unknown as AttachmentDTO);
        } else {
          const message =
            typeof payload.error === 'string'
              ? payload.error
              : xhr.status === 413
                ? 'File exceeds the maximum allowed size.'
                : `Upload failed (${xhr.status})`;
          reject(
            new ApiError(
              message,
              xhr.status,
              typeof payload.code === 'string' ? payload.code : undefined
            )
          );
        }
      };

      xhr.onerror = () => {
        reject(
          new ApiError('Network error while uploading file. Check your connection and retry.', 0, 'NETWORK')
        );
      };

      xhr.ontimeout = () => {
        reject(new ApiError('Upload timed out. Please retry.', 408, 'TIMEOUT'));
      };

      xhr.send(formData);
    });
  },

  getAttachmentSignedUrl: (attachmentId: number, download = false) =>
    request<{
      url: string;
      expiresAt: string;
      fileName: string;
      fileType: string;
      storageProvider: 'supabase';
    }>(`/api/attachments/${attachmentId}/url${download ? '?download=true' : ''}`),

  deleteAttachment: (attachmentId: number) =>
    request<{ deleted: boolean; id: number; resourceId: number }>(`/api/attachments/${attachmentId}`, {
      method: 'DELETE',
    }),

  extractMetadata: (url: string, useAI = true) =>
    request<ExtractedMetadataDTO>('/api/metadata/extract', {
      method: 'POST',
      body: { url, useAI },
      requireOnline: true,
    }),

  getAIProviderManager: () => request<any>('/api/ai/keys'),
  testAIProviderKey: (data: { provider: 'gemini'|'openai'|'custom'; apiKey: string; baseUrl?: string; defaultModel?: string }) =>
    request<{ test: { valid: boolean; message: string; latencyMs: number } }>('/api/ai/keys', { method: 'POST', body: { ...data, action: 'test' }, requireOnline: true, timeoutMs: 60000 }),
  testSavedAIProviderKey: (keyId: string) =>
    request<{ test: { valid: boolean; message: string }; key?: any }>('/api/ai/keys', { method: 'POST', body: { action: 'test_saved', keyId }, requireOnline: true, timeoutMs: 60000 }),
  addAIProviderKey: (data: { provider: 'gemini'|'openai'|'custom'; label: string; apiKey: string; baseUrl?: string; defaultModel?: string }) =>
    request<{ key: any }>('/api/ai/keys', { method: 'POST', body: data, requireOnline: true, timeoutMs: 60000 }),
  updateAIProviderKey: (data: { keyId: string; enabled?: boolean; label?: string; apiKey?: string }) =>
    request<{ key: any }>('/api/ai/keys', { method: 'PATCH', body: data, requireOnline: true, timeoutMs: 60000 }),
  deleteAIProviderKey: (keyId: string) =>
    request<{ ok: boolean }>('/api/ai/keys?id='+encodeURIComponent(keyId), { method: 'DELETE' }),
  saveAIProviderConfig: (data: { primaryProvider: 'gemini'|'openai'|'custom'; primaryKeyId: string|null; primaryModel: string; fallbackChain?: any[]; allowLegacyFallback?: boolean }) =>
    request<any>('/api/ai/config', { method: 'PUT', body: data }),
  discoverAIProviderModels: (data: { provider: 'gemini'|'openai'|'custom'; keyId?: string; apiKey?: string; baseUrl?: string }) =>
    request<any>('/api/ai/models', { method: 'POST', body: data, requireOnline: true, timeoutMs: 60000 }),
  getAISettings: () => request<AISettingsDTO>('/api/ai/settings'),
  getAIUsage: () => request<AIUsageDTO>('/api/ai/usage'),
  saveAISettings: (data: {
    provider: AIProviderId;
    selectedModel: string;
    apiKey?: string;
    useWorkspaceKey?: boolean;
    baseUrl?: string;
  }) => request<AISettingsDTO>('/api/ai/settings', { method: 'PUT', body: data }),
  removeAIKey: () => request<AISettingsDTO>('/api/ai/settings/key', { method: 'DELETE' }),
  testAIConnection: (data: {
    provider: AIProviderId;
    selectedModel: string;
    apiKey?: string;
    useWorkspaceKey?: boolean;
    baseUrl?: string;
  }) =>
    request<{ ok: boolean; latencyMs: number; message: string }>('/api/ai/test', {
      method: 'POST',
      body: data,
      requireOnline: true,
      // Provider connection checks can take longer than normal API calls.
      timeoutMs: 60_000,
    }),
  reindexLibrary: () =>
    request<{ indexed: number; total: number }>('/api/ai/reindex', {
      method: 'POST',
      requireOnline: true,
    }),
  discover: (query: string) =>
    request<AIDiscoverResponseDTO>('/api/ai/discover', {
      method: 'POST',
      body: { query },
      requireOnline: true,
    }),

  downloadExport: async (format: 'json' | 'csv') => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new ApiError('Export requires an active internet connection.', 0, 'OFFLINE');
    }
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/export?format=${format}`, {
      headers,
      credentials: 'same-origin',
    });
    if (!res.ok) {
      throw new ApiError('Failed to export library.', res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `folio-library.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
