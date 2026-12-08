import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorageConfigDTO } from '../shared/types.ts';
import { ALLOWED_ATTACHMENT_MIME_TYPES } from '../shared/types.ts';
import { isSupabaseConfigured } from './supabase.ts';

const DEFAULT_MAX_MB = 20;
const DEFAULT_BUCKET = 'resource-attachments';
const SIGNED_URL_TTL_SECONDS = 15 * 60; // 15 minutes

export function getMaxAttachmentMb(): number {
  const raw = Number(process.env.MAX_ATTACHMENT_SIZE_MB || DEFAULT_MAX_MB);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_MB;
  return Math.min(Math.floor(raw), 50);
}

export function getMaxAttachmentBytes(): number {
  return getMaxAttachmentMb() * 1024 * 1024;
}

export function getSupabaseBucketName(): string {
  const name = process.env.SUPABASE_STORAGE_BUCKET?.trim();
  return name && /^[a-z0-9][a-z0-9-_]{1,61}[a-z0-9]$/.test(name) ? name : DEFAULT_BUCKET;
}

export function getStorageConfigDTO(): StorageConfigDTO {
  const maxFileSizeMb = getMaxAttachmentMb();
  return {
    provider: 'supabase',
    bucketName: getSupabaseBucketName(),
    maxFileSizeBytes: maxFileSizeMb * 1024 * 1024,
    maxFileSizeMb,
    allowedMimeTypes: [...ALLOWED_ATTACHMENT_MIME_TYPES],
    supabaseConfigured: isSupabaseConfigured(),
  };
}

/**
 * Inspects file magic bytes on the server so spoofed MIME types or extensions are rejected.
 */
export function detectAllowedMimeType(
  buffer: Buffer
): (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number] | null {
  if (!buffer || buffer.length < 8) return null;

  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

const MIME_TO_EXT: Record<(typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number], string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function sanitizeDisplayFileName(
  rawName: string,
  verifiedMime: (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number]
): string {
  const base = rawName.split(/[/\\]/).pop() || 'attachment';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

  if (!cleaned) {
    return `attachment.${MIME_TO_EXT[verifiedMime]}`;
  }
  return cleaned;
}

/**
 * Generates a strict user-scoped storage path:
 *   <auth_uid>/<resource_id>/<uuid>-<slug>.<ext>
 * Matches the Supabase Storage RLS policy `(storage.foldername(name))[1] = auth.uid()::text`.
 */
export function buildStoragePath(
  userUid: string,
  resourceId: number,
  displayName: string,
  verifiedMime: (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number]
): string {
  const safeUid = userUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeUid) {
    throw new Error('Invalid authenticated user identifier.');
  }
  const ext = MIME_TO_EXT[verifiedMime];
  const stem =
    displayName
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'file';

  return `${safeUid}/${resourceId}/${crypto.randomUUID()}-${stem}.${ext}`;
}

export async function uploadAttachmentToSupabase(
  supabase: SupabaseClient,
  storagePath: string,
  buffer: Buffer,
  mimeType: string
): Promise<void> {
  const bucket = getSupabaseBucketName();
  const { error } = await supabase.storage.from(bucket).upload(storagePath, buffer, {
    contentType: mimeType,
    upsert: false,
    cacheControl: '3600',
  });

  if (error) {
    const msg = error.message || 'Unknown storage error';
    if (msg.toLowerCase().includes('bucket') && msg.toLowerCase().includes('not found')) {
      throw new Error(
        `Supabase Storage bucket "${bucket}" does not exist yet. Run supabase/migrations/003_storage_bucket_and_policies.sql in your Supabase SQL Editor.`
      );
    }
    throw new Error(`Supabase Storage upload failed: ${msg}`);
  }
}

export async function createAttachmentSignedUrl(
  supabase: SupabaseClient,
  storagePath: string,
  options: { expiresInSeconds?: number; downloadFileName?: string } = {}
): Promise<{ url: string; expiresAt: string }> {
  const bucket = getSupabaseBucketName();
  const expiresIn = options.expiresInSeconds ?? SIGNED_URL_TTL_SECONDS;

  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(storagePath, expiresIn, {
    download: options.downloadFileName ? options.downloadFileName : undefined,
  });

  if (error || !data?.signedUrl) {
    throw new Error(`Could not generate signed URL: ${error?.message || 'Empty signed URL'}`);
  }

  return {
    url: data.signedUrl,
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  };
}

export async function deleteAttachmentsFromSupabase(
  supabase: SupabaseClient,
  storagePaths: string[]
): Promise<void> {
  if (storagePaths.length === 0) return;
  const bucket = getSupabaseBucketName();

  // Delete in safe batches of 100 paths
  for (let i = 0; i < storagePaths.length; i += 100) {
    const batch = storagePaths.slice(i, i + 100);
    const { error } = await supabase.storage.from(bucket).remove(batch);
    if (error) {
      throw new Error(`Failed to remove file from Supabase Storage: ${error.message}`);
    }
  }
}
