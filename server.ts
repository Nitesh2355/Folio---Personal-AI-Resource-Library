import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { invalidateProfileCache, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getSupabaseEnv,
  isSupabaseConfigured,
  resolveCanonicalAppUrl,
  supabaseSessionRefreshMiddleware,
} from './src/server/supabase.ts';
import { registerAuthRoutes } from './src/server/authRoutes.ts';
import { createUserRateLimiter } from './src/server/rateLimit.ts';
import { extractUrlMetadata, normalizeResourceUrl } from './src/server/metadata.ts';
import {
  buildStoragePath,
  createAttachmentSignedUrl,
  deleteAttachmentsFromSupabase,
  detectAllowedMimeType,
  getMaxAttachmentBytes,
  getMaxAttachmentMb,
  getStorageConfigDTO,
  sanitizeDisplayFileName,
  uploadAttachmentToSupabase,
} from './src/server/storage.ts';
import {
  buildResourceEmbeddingText,
  getAIProvider,
  isWorkspaceGeminiAvailable,
  resolveUserAIConfig,
} from './src/server/ai/index.ts';
import { trackAIUsage } from './src/server/ai/usage.ts';
import { handleProviderKeys, handleProviderConfig, handleProviderModels } from './src/server/ai/providerManager.ts';
import {
  createAttachmentRecord,
  createCategory,
  createResource,
  deleteAttachmentRecord,
  deleteCategory,
  deleteResource,
  deleteUserAccountData,
  findDuplicateResourceByUrl,
  getAISettingsDTO,
  getAIUsageDTO,
  getAttachmentById,
  getResourceById,
  getUserProfileStats,
  listAllUserTags,
  listResourceAttachments,
  listResources,
  listUserAttachmentStoragePaths,
  listUserCategories,
  removeAIKey,
  saveAISettings,
  searchByVectorSimilarity,
  updateCategory,
  updateResource,
  updateUserProfile,
  upsertResourceEmbedding,
  verifyResourceOwnership,
} from './src/db/repository.ts';
import { AI_PROVIDERS, type AIProviderId, type ResourceType } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RESOURCE_TYPE_ENUM = z.enum([
  'ai_tool',
  'website',
  'github_repo',
  'youtube_video',
  'instagram_link',
  'article',
  'tutorial',
  'software',
  'prompts',
  'other',
]);

const createResourceSchema = z.object({
  url: z.string().max(2048),
  relatedUrl: z.string().max(2048).nullable().optional().default(''),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional().default(''),
  resourceType: RESOURCE_TYPE_ENUM.optional().default('website'),
  personalNotes: z.string().max(10000).optional().default(''),
  isFavourite: z.boolean().optional().default(false),
  categoryIds: z.array(z.number().int().positive()).max(10).optional().default([]),
  tags: z.array(z.string().min(1).max(40)).max(15).optional().default([]),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const updateResourceSchema = createResourceSchema.partial();

const categorySchema = z.object({
  name: z.string().min(1, 'Category name is required').max(60),
  description: z.string().max(240).nullable().optional(),
});

const profileUpdateSchema = z.object({
  displayName: z.string().max(80).optional(),
  themePreference: z.enum(['light', 'dark', 'system']).optional(),
});

const aiSettingsSchema = z.object({
  provider: z.enum(['gemini', 'openai', 'other']),
  selectedModel: z.string().min(1).max(200),
  apiKey: z.string().max(300).optional(),
  useWorkspaceKey: z.boolean().optional(),
  baseUrl: z.string().url().max(300).optional(),
});

const aiTestSchema = z.object({
  provider: z.enum(['gemini', 'openai', 'other']),
  selectedModel: z.string().min(1).max(200),
  apiKey: z.string().max(300).optional(),
  useWorkspaceKey: z.boolean().optional(),
  baseUrl: z.string().url().max(300).optional(),
});

const extractSchema = z.object({
  url: z.string().min(3).max(2048),
  useAI: z.boolean().optional().default(true),
});

const discoverSchema = z.object({
  query: z.string().min(2).max(500),
});

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function generateAndStoreEmbeddingInBackground(
  supabase: SupabaseClient,
  userId: string,
  resource: {
    id: number;
    title: string;
    description: string;
    domain: string;
    resourceType: string;
    personalNotes: string;
    categories: { name: string }[];
    tags: { name: string }[];
  }
) {
  try {
    const aiConfig = await resolveUserAIConfig(supabase, userId);
    if (!aiConfig) return;
    const text = buildResourceEmbeddingText({
      title: resource.title,
      description: resource.description,
      domain: resource.domain,
      resourceType: resource.resourceType,
      personalNotes: resource.personalNotes,
      categories: resource.categories.map((c) => c.name),
      tags: resource.tags.map((t) => t.name),
    });
    const vector = aiConfig.provider === 'other' ? null : await trackAIUsage(
      supabase, userId, { provider: aiConfig.provider, model: aiConfig.adapter.embeddingModel || aiConfig.model, action: 'embedding' },
      () => aiConfig.adapter.generateEmbedding(aiConfig.apiKey, text)
    );
    if (vector) {
      await upsertResourceEmbedding(
        supabase,
        userId,
        resource.id,
        aiConfig.provider,
        aiConfig.adapter.embeddingModel,
        vector
      );
    }
  } catch (error) {
    console.error('Background embedding update failed:', error);
  }
}

function resolveListenConfig(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let cliPort: string | undefined;
  let cliHost: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      cliPort = args[i + 1];
      i++;
    } else if (arg.startsWith('--port=')) {
      cliPort = arg.slice('--port='.length);
    } else if (arg === '--host' && args[i + 1]) {
      cliHost = args[i + 1];
      i++;
    } else if (arg.startsWith('--host=')) {
      cliHost = arg.slice('--host='.length);
    }
  }
  const parsedPort = Number(cliPort || process.env.PORT || 3000);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const host = cliHost || process.env.HOST || '0.0.0.0';
  return { port, host };
}

async function createServerApp() {
  const app = express();
  const { port: PORT, host: HOST } = resolveListenConfig();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use('/api', (req, res, next) => {
    if (req.path !== '/health' && req.path !== '/public-config') {
      res.setHeader('Cache-Control', 'private, no-store');
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Refresh expiring Supabase SSR auth cookies across requests
  app.use(supabaseSessionRefreshMiddleware);

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      backend: 'supabase',
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  // Public client configuration (exposes ONLY public Supabase URL, publishable key, and canonical app URL)
  app.get('/api/public-config', (req, res) => {
    const env = getSupabaseEnv();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: Boolean(env),
      supabaseUrl: env?.url ?? '',
      supabasePublishableKey: env?.publishableKey ?? '',
      appUrl: resolveCanonicalAppUrl(req),
    });
  });

  // Official @supabase/ssr OAuth (/auth/google, /auth/callback) and cross-device email verifyOtp (/auth/confirm)
  registerAuthRoutes(app);

  const aiRateLimit = createUserRateLimiter({ windowMs: 60_000, maxRequests: 20, name: 'AI' });
  const metadataRateLimit = createUserRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    name: 'metadata extraction',
  });
  const uploadRateLimit = createUserRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    name: 'file upload',
  });

  const attachmentUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: getMaxAttachmentBytes(),
      files: 1,
    },
  });

  // ── Combined Dashboard Bootstrap (1 request instead of 4) ─────────────────
  app.get('/api/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const supabase = req.supabase!;
      const userId = req.profile!.id;
      const [categories, recentRes, favRes, aiSettings] = await Promise.all([
        listUserCategories(supabase, userId),
        // Fetch one consistent newest-first feed across every resource type.
        // A separate prompts query could displace newer items or make the feed incomplete.
        listResources({ supabase, userId, sort: 'newest', limit: 20, offset: 0 }),
        listResources({ supabase, userId, favouriteOnly: true, sort: 'newest', limit: 6, offset: 0 }),
        getAISettingsDTO(supabase, userId),
      ]);
      res.json({
        categories,
        recentResources: recentRes.items,
        favouriteResources: favRes.items,
        totalResources: recentRes.total,
        aiSettings,
      });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load library overview.' });
    }
  });

  // ── Profile & Account ─────────────────────────────────────────────────────
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const profile = await getUserProfileStats(req.supabase!, req.profile!.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found.' });
      res.json(profile);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profile.' });
    }
  });

  app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    }
    try {
      const updated = await updateUserProfile(req.supabase!, req.profile!.id, parsed.data);
      invalidateProfileCache(req.profile!.id);
      res.json(updated);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update profile.' });
    }
  });

  app.delete('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storagePaths = await listUserAttachmentStoragePaths(req.supabase!, req.profile!.id);
      if (storagePaths.length > 0) {
        await deleteAttachmentsFromSupabase(req.supabase!, storagePaths);
      }
      await deleteUserAccountData(req.supabase!, req.profile!.id);
      invalidateProfileCache(req.profile!.id);
      res.json({ deleted: true });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete account data.' });
    }
  });

  // ── Categories ────────────────────────────────────────────────────────────
  app.get('/api/categories', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await listUserCategories(req.supabase!, req.profile!.id);
      res.json({ categories: list });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load categories.' });
    }
  });

  app.post('/api/categories', requireAuth, async (req: AuthRequest, res) => {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category.' });
    }
    try {
      const created = await createCategory(
        req.supabase!,
        req.profile!.id,
        parsed.data.name,
        parsed.data.description
      );
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to create category.';
      res.status(msg.includes('already exists') ? 409 : 500).json({ error: msg });
    }
  });

  app.patch('/api/categories/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid category ID.' });
    }
    const parsed = categorySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category update.' });
    }
    try {
      const updated = await updateCategory(req.supabase!, req.profile!.id, id, parsed.data);
      if (!updated) return res.status(404).json({ error: 'Category not found.' });
      res.json(updated);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update category.';
      res.status(msg.includes('already exists') ? 409 : 500).json({ error: msg });
    }
  });

  app.delete('/api/categories/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid category ID.' });
    }
    try {
      const deleted = await deleteCategory(req.supabase!, req.profile!.id, id);
      if (!deleted) return res.status(404).json({ error: 'Category not found.' });
      res.json({ deleted: true });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete category.' });
    }
  });

  // ── Tags ──────────────────────────────────────────────────────────────────
  app.get('/api/tags', requireAuth, async (req: AuthRequest, res) => {
    try {
      const tagsList = await listAllUserTags(req.supabase!, req.profile!.id);
      res.json({ tags: tagsList });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load tags.' });
    }
  });

  // ── Resources CRUD ────────────────────────────────────────────────────────
  app.get('/api/resources', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;
      const resourceType =
        typeof req.query.resourceType === 'string' &&
        RESOURCE_TYPE_ENUM.safeParse(req.query.resourceType).success
          ? (req.query.resourceType as ResourceType)
          : undefined;
      const favouriteOnly = req.query.favourite === 'true';
      const sort =
        req.query.sort === 'oldest' || req.query.sort === 'alpha' ? req.query.sort : 'newest';
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const offset = req.query.offset ? Number(req.query.offset) : 0;

      const result = await listResources({
        supabase: req.supabase!,
        userId: req.profile!.id,
        q,
        categoryId: categoryId && Number.isInteger(categoryId) ? categoryId : undefined,
        resourceType,
        favouriteOnly,
        sort,
        limit,
        offset,
      });
      res.json(result);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load resources.' });
    }
  });

  app.get('/api/resources/check-duplicate', requireAuth, async (req: AuthRequest, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const excludeId = req.query.excludeId ? Number(req.query.excludeId) : undefined;
    if (!rawUrl.trim()) {
      return res.json({ duplicate: null });
    }
    try {
      const { normalizedUrl } = normalizeResourceUrl(rawUrl);
      const duplicate = await findDuplicateResourceByUrl(
        req.supabase!,
        req.profile!.id,
        normalizedUrl,
        excludeId && Number.isInteger(excludeId) ? excludeId : undefined
      );
      res.json({ duplicate });
    } catch {
      res.json({ duplicate: null });
    }
  });

  app.get('/api/resources/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    try {
      const resource = await getResourceById(req.supabase!, req.profile!.id, id);
      if (!resource) return res.status(404).json({ error: 'Resource not found.' });
      res.json(resource);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load resource.' });
    }
  });

  app.post('/api/resources', requireAuth, async (req: AuthRequest, res) => {
    const parsed = createResourceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid resource data.' });
    }
    try {
      let normalized: { url: string; normalizedUrl: string; domain: string };
      if (parsed.data.url.trim()) {
        normalized = normalizeResourceUrl(parsed.data.url);
      } else {
        const categoryIds = parsed.data.categoryIds ?? [];
        if (categoryIds.length === 0) {
          return res.status(400).json({ error: 'A URL is required unless this resource is saved in the Prompts category.' });
        }
        const { data: promptCategories, error: categoryError } = await req.supabase!
          .from('categories')
          .select('id, name')
          .eq('user_id', req.profile!.id)
          .in('id', categoryIds);
        if (categoryError) throw categoryError;
        const isPromptCategory = (promptCategories ?? []).some(
          (category) => category.name.trim().toLowerCase() === 'prompts'
        );
        if (!isPromptCategory) {
          return res.status(400).json({ error: 'A URL is required for this category.' });
        }
        normalized = {
          url: '',
          normalizedUrl: `prompt:${Date.now()}:${Math.random().toString(36).slice(2)}`,
          domain: 'prompts',
        };
      }
      const relatedUrl = parsed.data.relatedUrl?.trim() ? normalizeResourceUrl(parsed.data.relatedUrl).url : null;
      const created = await createResource(req.supabase!, req.profile!.id, {
        ...parsed.data,
        relatedUrl,
        url: normalized.url,
        normalizedUrl: normalized.normalizedUrl,
        domain: normalized.domain,
      });

      // Index semantic embedding asynchronously if an AI provider is configured
      void generateAndStoreEmbeddingInBackground(req.supabase!, req.profile!.id, created);

      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save resource.';
      res.status(msg.includes('valid HTTP') || msg.includes('not allowed') ? 400 : 500).json({ error: msg });
    }
  });

  app.patch('/api/resources/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    const parsed = updateResourceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    }
    try {
      let urlFields: { url?: string; relatedUrl?: string | null; normalizedUrl?: string; domain?: string } = {};
      if (parsed.data.relatedUrl !== undefined) {
        const related = parsed.data.relatedUrl?.trim() ?? '';
        urlFields.relatedUrl = related ? normalizeResourceUrl(related).url : null;
      }
      if (parsed.data.url) {
        const primaryFields = normalizeResourceUrl(parsed.data.url);
        urlFields = { ...urlFields, ...primaryFields };
      }
      const updated = await updateResource(req.supabase!, req.profile!.id, id, {
        ...parsed.data,
        ...urlFields,
      });
      if (!updated) return res.status(404).json({ error: 'Resource not found.' });

      if (
        parsed.data.title !== undefined ||
        parsed.data.description !== undefined ||
        parsed.data.personalNotes !== undefined ||
        parsed.data.categoryIds !== undefined ||
        parsed.data.tags !== undefined
      ) {
        void generateAndStoreEmbeddingInBackground(req.supabase!, req.profile!.id, updated);
      }

      res.json(updated);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update resource.';
      res.status(msg.includes('valid HTTP') || msg.includes('not allowed') ? 400 : 500).json({ error: msg });
    }
  });

  app.delete('/api/resources/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    try {
      const owned = await verifyResourceOwnership(req.supabase!, req.profile!.id, id);
      if (!owned) return res.status(404).json({ error: 'Resource not found.' });

      // Remove Supabase Storage objects before deleting the resource so no orphans remain
      const storagePaths = await listUserAttachmentStoragePaths(req.supabase!, req.profile!.id, id);
      if (storagePaths.length > 0) {
        await deleteAttachmentsFromSupabase(req.supabase!, storagePaths);
      }

      const deleted = await deleteResource(req.supabase!, req.profile!.id, id);
      if (!deleted) return res.status(404).json({ error: 'Resource not found.' });
      res.json({ deleted: true });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete resource.' });
    }
  });

  // ── File Attachments & Supabase Storage ───────────────────────────────────
  app.get('/api/storage/config', requireAuth, (_req: AuthRequest, res) => {
    res.json(getStorageConfigDTO());
  });

  app.get('/api/resources/:id/attachments', requireAuth, async (req: AuthRequest, res) => {
    const resourceId = Number(req.params.id);
    if (!Number.isInteger(resourceId) || resourceId <= 0) {
      return res.status(400).json({ error: 'Invalid resource ID.' });
    }
    try {
      const owned = await verifyResourceOwnership(req.supabase!, req.profile!.id, resourceId);
      if (!owned) return res.status(404).json({ error: 'Resource not found.' });
      const attachments = await listResourceAttachments(req.supabase!, req.profile!.id, resourceId);
      res.json({ attachments });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load attachments.' });
    }
  });

  app.post(
    '/api/resources/:id/attachments',
    requireAuth,
    uploadRateLimit,
    (req: AuthRequest, res, next) => {
      attachmentUpload.single('file')(req, res, (err: unknown) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res
              .status(413)
              .json({ error: `File exceeds the ${getMaxAttachmentMb()} MB per-file limit.` });
          }
          return res.status(400).json({ error: `Upload error: ${err.message}` });
        }
        return res.status(400).json({ error: 'Could not process the uploaded file.' });
      });
    },
    async (req: AuthRequest, res) => {
      const resourceId = Number(req.params.id);
      if (!Number.isInteger(resourceId) || resourceId <= 0) {
        return res.status(400).json({ error: 'Invalid resource ID.' });
      }

      const file = req.file;
      if (!file || !file.buffer || file.size === 0) {
        return res.status(400).json({ error: 'Please select a non-empty PDF or image file.' });
      }

      if (file.size > getMaxAttachmentBytes()) {
        return res
          .status(413)
          .json({ error: `File exceeds the ${getMaxAttachmentMb()} MB per-file limit.` });
      }

      // Inspect magic bytes on the server to prevent spoofed extensions/MIME types
      const verifiedMime = detectAllowedMimeType(file.buffer);
      if (!verifiedMime) {
        return res.status(400).json({
          error: 'Unsupported file format. Only PDF, JPG, JPEG, PNG, and WEBP files are allowed.',
        });
      }

      try {
        const owned = await verifyResourceOwnership(req.supabase!, req.profile!.id, resourceId);
        if (!owned) {
          return res.status(404).json({ error: 'Resource not found.' });
        }

        const displayName = sanitizeDisplayFileName(file.originalname || 'attachment', verifiedMime);
        const storagePath = buildStoragePath(req.profile!.id, resourceId, displayName, verifiedMime);

        await uploadAttachmentToSupabase(req.supabase!, storagePath, file.buffer, verifiedMime);
        try {
          const attachment = await createAttachmentRecord(req.supabase!, req.profile!.id, {
            resourceId,
            fileName: displayName,
            fileType: verifiedMime,
            fileSize: file.size,
            storagePath,
          });
          return res.status(201).json(attachment);
        } catch (dbErr) {
          // Roll back uploaded Supabase Storage object so no orphan remains if metadata insert fails
          await deleteAttachmentsFromSupabase(req.supabase!, [storagePath]).catch((cleanupErr) => {
            console.error('Failed to roll back Supabase attachment after DB error:', cleanupErr);
          });
          throw dbErr;
        }
      } catch (error: unknown) {
        console.error('Attachment upload failed:', error);
        const msg = error instanceof Error ? error.message : 'Failed to upload attachment.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.get('/api/attachments/:id/url', requireAuth, async (req: AuthRequest, res) => {
    const attachmentId = Number(req.params.id);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      return res.status(400).json({ error: 'Invalid attachment ID.' });
    }
    const download = req.query.download === 'true' || req.query.download === '1';

    try {
      const attachment = await getAttachmentById(req.supabase!, req.profile!.id, attachmentId);
      if (!attachment) {
        return res.status(404).json({ error: 'Attachment not found.' });
      }

      const signed = await createAttachmentSignedUrl(req.supabase!, attachment.storagePath, {
        expiresInSeconds: 15 * 60,
        downloadFileName: download ? attachment.fileName : undefined,
      });

      return res.json({
        url: signed.url,
        expiresAt: signed.expiresAt,
        fileName: attachment.fileName,
        fileType: attachment.fileType,
        storageProvider: 'supabase',
      });
    } catch (error: unknown) {
      console.error('Failed to issue signed attachment URL:', error);
      return res
        .status(500)
        .json({ error: error instanceof Error ? error.message : 'Failed to generate access link.' });
    }
  });

  app.delete('/api/attachments/:id', requireAuth, async (req: AuthRequest, res) => {
    const attachmentId = Number(req.params.id);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      return res.status(400).json({ error: 'Invalid attachment ID.' });
    }

    try {
      const existing = await getAttachmentById(req.supabase!, req.profile!.id, attachmentId);
      if (!existing) {
        return res.status(404).json({ error: 'Attachment not found.' });
      }

      await deleteAttachmentsFromSupabase(req.supabase!, [existing.storagePath]);
      await deleteAttachmentRecord(req.supabase!, req.profile!.id, attachmentId);
      return res.json({ deleted: true, id: attachmentId, resourceId: existing.resourceId });
    } catch (error: unknown) {
      console.error('Failed to delete attachment:', error);
      return res
        .status(500)
        .json({ error: error instanceof Error ? error.message : 'Failed to delete attachment.' });
    }
  });

  // ── Metadata Extraction & Smart Categorization ────────────────────────────
  app.post('/api/metadata/extract', requireAuth, metadataRateLimit, async (req: AuthRequest, res) => {
    const parsed = extractSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a valid URL.' });
    }

    try {
      // Fetch page metadata and the user's category list concurrently to reduce waiting time.
      const [raw, userCategories, aiConfig] = await Promise.all([
        extractUrlMetadata(parsed.data.url),
        listUserCategories(req.supabase!, req.profile!.id),
        parsed.data.useAI ? resolveUserAIConfig(req.supabase!, req.profile!.id) : Promise.resolve(null),
      ]);
      const duplicateResource = await findDuplicateResourceByUrl(
        req.supabase!,
        req.profile!.id,
        raw.normalizedUrl
      );

      let aiSuggested = null;
      let aiNotice: string | null = null;

      if (parsed.data.useAI) {
        if (!aiConfig) {
          aiNotice =
            'Connect an AI provider in Settings to automatically generate a title, short description, type, category and tags. Basic link metadata is shown for now.';
        } else {
          try {
            aiSuggested = await trackAIUsage(
              req.supabase!, req.profile!.id,
              { provider: aiConfig.provider, model: aiConfig.model, action: 'metadata' },
              () => aiConfig.adapter.analyzeResource(aiConfig.apiKey, aiConfig.model, {
              url: raw.url,
              domain: raw.domain,
              rawTitle: raw.title,
              rawDescription: raw.description,
              detectedType: raw.resourceType,
              existingCategories: userCategories.map((c) => ({
                id: c.id,
                name: c.name,
                description: c.description,
              })),
              limitedMetadata: raw.limitedMetadata,
            })
            );
          } catch (aiErr) {
            console.error('AI metadata analysis error:', aiErr);
            aiNotice = 'AI categorization could not complete right now. Basic metadata was extracted instead.';
          }
        }
      }

      res.json({
        ...raw,
        duplicateResource,
        aiSuggested,
        aiNotice,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to process URL.';
      res.status(400).json({ error: msg });
    }
  });

  // ── Multi-key AI Provider Manager ─────────────────────────────────────────
  app.get('/api/ai/keys', requireAuth, (req: AuthRequest, res) => handleProviderKeys(req, res));
  app.post('/api/ai/keys', requireAuth, aiRateLimit, (req: AuthRequest, res) => handleProviderKeys(req, res));
  app.patch('/api/ai/keys', requireAuth, aiRateLimit, (req: AuthRequest, res) => handleProviderKeys(req, res));
  app.delete('/api/ai/keys', requireAuth, (req: AuthRequest, res) => handleProviderKeys(req, res));
  app.get('/api/ai/config', requireAuth, (req: AuthRequest, res) => handleProviderConfig(req, res));
  app.put('/api/ai/config', requireAuth, (req: AuthRequest, res) => handleProviderConfig(req, res));
  app.post('/api/ai/models', requireAuth, aiRateLimit, (req: AuthRequest, res) => handleProviderModels(req, res));

  // ── AI Configuration (BYOK) ───────────────────────────────────────────────
  app.get('/api/ai/usage', requireAuth, async (req: AuthRequest, res) => {
    try {
      const usage = await getAIUsageDTO(req.supabase!, req.profile!.id);
      res.json(usage);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load AI usage.' });
    }
  });

  app.get('/api/ai/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dto = await getAISettingsDTO(req.supabase!, req.profile!.id);
      res.json(dto);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load AI settings.' });
    }
  });

  app.put('/api/ai/settings', requireAuth, async (req: AuthRequest, res) => {
    const parsed = aiSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI configuration.' });
    }
    if (parsed.data.provider === 'other' && !parsed.data.baseUrl) {
      return res.status(400).json({ error: 'Enter the API Base URL for your Other provider.' });
    }
    const providerMeta = AI_PROVIDERS[parsed.data.provider];
    if (parsed.data.provider !== 'other' && !providerMeta.models.some((m) => m.id === parsed.data.selectedModel)) {
      return res.status(400).json({ error: 'Selected model is not supported for this provider.' });
    }
    if (parsed.data.useWorkspaceKey && (parsed.data.provider !== 'gemini' || !isWorkspaceGeminiAvailable())) {
      return res.status(400).json({ error: 'Workspace Gemini key is not available on this server.' });
    }
    try {
      const updated = await saveAISettings(req.supabase!, req.profile!.id, parsed.data);
      res.json(updated);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save AI configuration.' });
    }
  });

  app.delete('/api/ai/settings/key', requireAuth, async (req: AuthRequest, res) => {
    try {
      const updated = await removeAIKey(req.supabase!, req.profile!.id);
      res.json(updated);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to remove API key.' });
    }
  });

  app.post('/api/ai/test', requireAuth, aiRateLimit, async (req: AuthRequest, res) => {
    const parsed = aiTestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid test parameters.' });
    }

    const { provider, selectedModel, apiKey, useWorkspaceKey } = parsed.data;

    let keyToTest = apiKey?.trim() || '';
    if (!keyToTest) {
      if (useWorkspaceKey && provider === 'gemini' && isWorkspaceGeminiAvailable()) {
        keyToTest = process.env.GEMINI_API_KEY!.trim();
      } else {
        const existingConfig = await resolveUserAIConfig(req.supabase!, req.profile!.id);
        if (existingConfig && existingConfig.provider === provider) {
          keyToTest = existingConfig.apiKey;
        }
      }
    }

    if (!keyToTest) {
      return res.status(400).json({
        ok: false,
        latencyMs: 0,
        message: 'Enter an API key first to test the connection.',
      });
    }

    const settings = await getAISettingsDTO(req.supabase!, req.profile!.id);
    const adapter = getAIProvider(provider, parsed.data.baseUrl || settings.baseUrl || undefined);
    const result = await trackAIUsage(
      req.supabase!, req.profile!.id,
      { provider, model: selectedModel, action: 'connection_test' },
      () => adapter.testConnection(keyToTest, selectedModel)
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/ai/reindex', requireAuth, aiRateLimit, async (req: AuthRequest, res) => {
    try {
      const aiConfig = await resolveUserAIConfig(req.supabase!, req.profile!.id);
      if (!aiConfig) {
        return res.status(400).json({
          error: 'Configure an AI provider in Settings before indexing embeddings.',
        });
      }

      const { items } = await listResources({
        supabase: req.supabase!,
        userId: req.profile!.id,
        limit: 200,
        offset: 0,
      });
      let indexed = 0;
      for (const item of items) {
        const text = buildResourceEmbeddingText({
          title: item.title,
          description: item.description,
          domain: item.domain,
          resourceType: item.resourceType,
          personalNotes: item.personalNotes,
          categories: item.categories.map((c) => c.name),
          tags: item.tags.map((t) => t.name),
        });
        const vec = aiConfig.provider === 'other' ? null : await trackAIUsage(
          req.supabase!, req.profile!.id,
          { provider: aiConfig.provider, model: aiConfig.adapter.embeddingModel || aiConfig.model, action: 'embedding' },
          () => aiConfig.adapter.generateEmbedding(aiConfig.apiKey, text)
        );
        if (vec) {
          await upsertResourceEmbedding(
            req.supabase!,
            req.profile!.id,
            item.id,
            aiConfig.provider,
            aiConfig.adapter.embeddingModel,
            vec
          );
          indexed++;
        }
      }

      res.json({ indexed, total: items.length });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to index library.' });
    }
  });

  // ── AI Discover (Hybrid pgvector Semantic + Full-Text + AI Reasoning) ────
  app.post('/api/ai/discover', requireAuth, aiRateLimit, async (req: AuthRequest, res) => {
    const parsed = discoverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a search query (at least 2 characters).' });
    }

    const aiConfig = await resolveUserAIConfig(req.supabase!, req.profile!.id);
    if (!aiConfig) {
      return res.status(400).json({
        code: 'AI_NOT_CONFIGURED',
        error:
          'No AI provider is configured yet. Connect your Google Gemini or OpenAI API key in Settings to use AI Discover.',
      });
    }

    try {
      const query = parsed.data.query.trim();
      const { items: allResources } = await listResources({
        supabase: req.supabase!,
        userId: req.profile!.id,
        limit: 250,
        offset: 0,
        sort: 'newest',
      });

      if (allResources.length === 0) {
        return res.json({
          query,
          summary: 'Your library is currently empty. Save a few resources first so AI Discover can search them.',
          matches: [],
          providerUsed: aiConfig.provider,
          modelUsed: aiConfig.model,
          usedEmbeddings: false,
        });
      }

      const byId = new Map(allResources.map((r) => [r.id, r]));
      const semanticScores = new Map<number, number>();
      let usedEmbeddings = false;

      // 1. Semantic similarity via Supabase pgvector RPC
      const queryEmbedding = aiConfig.provider === 'other' ? null : await trackAIUsage(
        req.supabase!, req.profile!.id,
        { provider: aiConfig.provider, model: aiConfig.adapter.embeddingModel || aiConfig.model, action: 'embedding' },
        () => aiConfig.adapter.generateEmbedding(aiConfig.apiKey, query)
      );
      if (queryEmbedding) {
        const vectorHits = await searchByVectorSimilarity(
          req.supabase!,
          aiConfig.provider,
          queryEmbedding,
          20
        );
        if (vectorHits.length > 0) {
          usedEmbeddings = true;
          for (const hit of vectorHits) {
            semanticScores.set(hit.resourceId, hit.similarity);
          }
        }
      }

      // 2. Keyword / token / tag / category scoring
      const tokens = query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);

      const scoredCandidates = allResources.map((r) => {
        const haystack = [
          r.title,
          r.description,
          r.domain,
          r.resourceType,
          r.personalNotes,
          ...r.categories.map((c) => c.name),
          ...r.tags.map((t) => t.name),
        ]
          .join(' ')
          .toLowerCase();

        let keywordScore = 0;
        for (const token of tokens) {
          if (haystack.includes(token)) {
            keywordScore += 1;
          }
        }
        const normalizedKeyword = tokens.length > 0 ? keywordScore / tokens.length : 0;
        const semantic = semanticScores.get(r.id) ?? 0;
        const combinedScore = semantic * 0.65 + normalizedKeyword * 0.35;
        return { resource: r, semantic, keywordScore, combinedScore };
      });

      scoredCandidates.sort((a, b) => b.combinedScore - a.combinedScore);
      const topCandidates = scoredCandidates.slice(0, 35);

      const recommendation = await trackAIUsage(
        req.supabase!, req.profile!.id,
        { provider: aiConfig.provider, model: aiConfig.model, action: 'discover' },
        () => aiConfig.adapter.recommendResources(
        aiConfig.apiKey,
        aiConfig.model,
        query,
        topCandidates.map((c) => ({
          id: c.resource.id,
          title: c.resource.title,
          description: c.resource.description,
          url: c.resource.url,
          domain: c.resource.domain,
          resourceType: c.resource.resourceType,
          categories: c.resource.categories.map((cat) => cat.name),
          tags: c.resource.tags.map((tag) => tag.name),
          personalNotes: c.resource.personalNotes,
          semanticScore: c.semantic,
        }))
      )
      );

      const scoreLookup = new Map(topCandidates.map((c) => [c.resource.id, c]));
      const matches = recommendation.matches
        .map((m) => {
          const resource = byId.get(m.resourceId);
          if (!resource) return null;
          const scores = scoreLookup.get(m.resourceId);
          const hasSemantic = Boolean(scores && scores.semantic > 0.35);
          const hasKeyword = Boolean(scores && scores.keywordScore > 0);
          const matchType =
            hasSemantic && hasKeyword ? 'hybrid' : hasSemantic ? 'semantic' : 'keyword';
          return {
            resource,
            reason: m.reason,
            matchType,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.json({
        query,
        summary: recommendation.summary,
        matches,
        providerUsed: aiConfig.provider as AIProviderId,
        modelUsed: aiConfig.model,
        usedEmbeddings,
      });
    } catch (error: unknown) {
      console.error('AI Discover failed:', error);
      res.status(502).json({
        error:
          'AI Discover could not complete with your configured provider. Verify your API key and model in Settings.',
      });
    }
  });

  // ── Data Export (JSON / CSV) ──────────────────────────────────────────────
  app.get('/api/export', requireAuth, async (req: AuthRequest, res) => {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    try {
      const [{ items }, userCategories] = await Promise.all([
        listResources({
          supabase: req.supabase!,
          userId: req.profile!.id,
          limit: 500,
          offset: 0,
          sort: 'newest',
        }),
        listUserCategories(req.supabase!, req.profile!.id),
      ]);

      if (format === 'csv') {
        const headers = [
          'Title',
          'URL',
          'Domain',
          'Type',
          'Categories',
          'Tags',
          'Favourite',
          'Description',
          'Notes',
          'Date Saved',
        ];
        const rows = items.map((r) => [
          csvEscape(r.title),
          csvEscape(r.url),
          csvEscape(r.domain),
          csvEscape(r.resourceType),
          csvEscape(r.categories.map((c) => c.name).join('; ')),
          csvEscape(r.tags.map((t) => t.name).join('; ')),
          r.isFavourite ? 'Yes' : 'No',
          csvEscape(r.description),
          csvEscape(r.personalNotes),
          csvEscape(r.createdAt),
        ]);
        const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="folio-library.csv"');
        return res.send(csv);
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="folio-library.json"');
      res.json({
        exportedAt: new Date().toISOString(),
        accountEmail: req.profile!.email,
        categories: userCategories,
        resources: items,
      });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Export failed.' });
    }
  });

  const httpServer = http.createServer(app);

  // ── Frontend Serving (Vite middleware in dev, dist in prod) ───────────────
  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';

    if (hmrDisabled) {
      // Prevent @vite/client from opening doomed HMR WebSockets when HMR is disabled
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(`
const sheetsMap = new Map();
const dataMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext(ownerPath) {
  if (!dataMap.has(ownerPath)) dataMap.set(ownerPath, {});
  return {
    get data() { return dataMap.get(ownerPath); },
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    // Never serve stale production PWA files copied into public/ during Vite dev mode.
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>{e.waitUntil(self.registration.unregister().then(()=>caches.keys().then(ks=>Promise.all(ks.map(k=>caches.delete(k))))))});"
      );
    });
    app.get('/registerSW.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send('// Service worker disabled in development mode\n');
    });
    app.get('/index.html', (_req, res) => {
      res.redirect(302, '/');
    });

    let viteInstance: Awaited<ReturnType<typeof import('vite').createServer>> | null = null;
    const viteReadyPromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: hmrDisabled ? false : { server: httpServer },
          ...(hmrDisabled ? { ws: false as const } : {}),
        },
        appType: 'spa',
      }).then((instance) => {
        viteInstance = instance;
        return instance;
      })
    );
    viteReadyPromise.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });

    app.use((req, res, next) => {
      if (viteInstance) {
        viteInstance.middlewares(req, res, next);
        return;
      }
      viteReadyPromise
        .then((instance) => instance.middlewares(req, res, next))
        .catch((err) => next(err));
    });

    return {
      app,
      httpServer,
      PORT,
      HOST,
      closeVite: () => (viteInstance ? viteInstance.close() : Promise.resolve()),
    };
  } else {
    // Vercel serves files in /public from its CDN. Express also serves the
    // same directory for local production runs (falling back to /dist if needed).
    const publicPath = path.resolve(__dirname, 'public');
    const distPath = path.resolve(__dirname, 'dist');
    const staticRoot = fs.existsSync(path.join(publicPath, 'index.html')) ? publicPath : distPath;
    app.use(
      express.static(staticRoot, {
        setHeaders(res, filePath) {
          if (/(?:index\.html|sw\.js|registerSW\.js|manifest\.webmanifest)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(staticRoot, 'index.html'));
    });

    return { app, httpServer, PORT, HOST, closeVite: null };
  }
}

const { app, httpServer, PORT, HOST, closeVite } = await createServerApp();

// Vercel detects the default-exported Express app at the repository root.
// Local development continues to use the existing HTTP server for Vite HMR.
export default app;

if (process.env.VERCEL !== '1') {
  let listenRetries = 0;
  const maxListenRetries = 10;

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && listenRetries < maxListenRetries) {
      listenRetries += 1;
      setTimeout(() => {
        httpServer.listen(PORT, HOST);
      }, 250);
      return;
    }
    console.error('HTTP server failed to start:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`Folio server (Supabase backend) listening on http://${HOST}:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    httpServer.close(() => {
      Promise.resolve(closeVite?.())
        .catch(() => {})
        .finally(() => process.exit(0));
    });
    // Force exit if keep-alive sockets linger during a quick restart
    setTimeout(() => process.exit(0), 2000).unref();
    void signal;
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
