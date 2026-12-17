import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AIProviderId,
  AISettingsDTO,
  AIUsageDTO,
  AIUsageEventDTO,
  AIUsageGroupDTO,
  AttachmentDTO,
  CategoryDTO,
  ResourceDTO,
  ResourceType,
  ThemePreference,
  UserProfileDTO,
} from '../shared/types.ts';
import { AI_PROVIDERS } from '../shared/types.ts';
import { encryptApiKey, isEncryptionSecretConfigured, maskApiKey } from '../server/crypto.ts';
import { isWorkspaceGeminiAvailable } from '../server/ai/index.ts';

function dbError(action: string, error: unknown): never {
  console.error(`Supabase database error (${action}):`, error);
  const message =
    error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  if (message.includes('relation') && message.includes('does not exist')) {
    throw new Error(
      'Database schema is not initialized in Supabase yet. Run the migrations in supabase/migrations/ in your Supabase SQL Editor.'
    );
  }
  throw new Error(`Failed to ${action}. Please try again.`);
}

interface ResourceRow {
  id: number;
  user_id: string;
  url: string;
  related_url: string | null;
  normalized_url: string;
  title: string;
  description: string;
  domain: string;
  resource_type: string;
  personal_notes: string;
  is_favourite: boolean;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

interface AttachmentRow {
  id: number;
  resource_id: number;
  user_id: string;
  file_name: string;
  file_type: string;
  file_size: number;
  storage_path: string;
  created_at: string;
}

function toAttachmentDTO(row: AttachmentRow): AttachmentDTO {
  return {
    id: Number(row.id),
    resourceId: Number(row.resource_id),
    fileName: row.file_name,
    fileType: row.file_type,
    fileSize: Number(row.file_size),
    storagePath: row.storage_path,
    storageProvider: 'supabase',
    createdAt: row.created_at,
  };
}

/**
 * Escapes PostgREST filter special characters so user search text cannot break `.or(...)` syntax.
 */
function sanitizeIlikePattern(raw: string): string {
  return raw.replace(/[%_,()\\"]/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function getUserProfileStats(
  supabase: SupabaseClient,
  userId: string
): Promise<UserProfileDTO | null> {
  try {
    const [profileRes, resCountRes, catCountRes, favCountRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, email, display_name, avatar_url, theme_preference, created_at')
        .eq('id', userId)
        .maybeSingle(),
      supabase.from('resources').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      supabase.from('categories').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      supabase
        .from('resources')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('is_favourite', true),
    ]);

    if (profileRes.error) throw profileRes.error;
    if (!profileRes.data) return null;

    const profile = profileRes.data;
    return {
      id: profile.id,
      uid: profile.id,
      email: profile.email,
      displayName: profile.display_name,
      avatarUrl: profile.avatar_url,
      themePreference: (profile.theme_preference as ThemePreference) || 'system',
      resourceCount: resCountRes.count ?? 0,
      categoryCount: catCountRes.count ?? 0,
      favouriteCount: favCountRes.count ?? 0,
      createdAt: profile.created_at,
    };
  } catch (error) {
    dbError('load user profile', error);
  }
}

export async function updateUserProfile(
  supabase: SupabaseClient,
  userId: string,
  updates: { displayName?: string; themePreference?: ThemePreference }
): Promise<UserProfileDTO> {
  try {
    const patch: Record<string, unknown> = {};
    if (updates.displayName !== undefined) {
      patch.display_name = updates.displayName.trim() || null;
    }
    if (updates.themePreference !== undefined) {
      patch.theme_preference = updates.themePreference;
    }

    const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
    if (error) throw error;

    const updated = await getUserProfileStats(supabase, userId);
    if (!updated) throw new Error('Profile not found');
    return updated;
  } catch (error) {
    dbError('update profile', error);
  }
}

export async function deleteUserAccountData(
  supabase: SupabaseClient,
  userId: string
): Promise<void> {
  try {
    // Primary path: delete auth.users row via security-definer RPC (cascades all user tables)
    const { error: rpcErr } = await supabase.rpc('delete_my_account');
    if (!rpcErr) return;

    console.warn('delete_my_account RPC unavailable, falling back to direct table cleanup:', rpcErr.message);
    await supabase.from('resources').delete().eq('user_id', userId);
    await supabase.from('categories').delete().eq('user_id', userId);
    await supabase.from('tags').delete().eq('user_id', userId);
    await supabase.from('ai_settings').delete().eq('user_id', userId);
    await supabase.from('profiles').delete().eq('id', userId);
  } catch (error) {
    dbError('delete account data', error);
  }
}

export async function listUserCategories(
  supabase: SupabaseClient,
  userId: string
): Promise<CategoryDTO[]> {
  try {
    const [catRes, linkRes] = await Promise.all([
      supabase
        .from('categories')
        .select('id, name, description, created_at')
        .eq('user_id', userId)
        .order('name', { ascending: true }),
      supabase.from('resource_categories').select('category_id').eq('user_id', userId),
    ]);

    if (catRes.error) throw catRes.error;

    // Category visibility must not depend on the optional resource-count query.
    // If relation counts are temporarily unavailable, still return every category.
    if (linkRes.error) {
      console.warn('Could not load category resource counts:', linkRes.error.message);
    }

    const counts = new Map<number, number>();
    for (const row of linkRes.data ?? []) {
      const catId = Number(row.category_id);
      counts.set(catId, (counts.get(catId) ?? 0) + 1);
    }

    return (catRes.data ?? []).map((r) => ({
      id: Number(r.id),
      name: r.name,
      description: r.description,
      resourceCount: counts.get(Number(r.id)) ?? 0,
      createdAt: r.created_at,
    }));
  } catch (error) {
    dbError('list categories', error);
  }
}

export async function createCategory(
  supabase: SupabaseClient,
  userId: string,
  name: string,
  description?: string | null
): Promise<CategoryDTO> {
  try {
    const cleanName = name.trim();
    const { data: existing, error: checkErr } = await supabase
      .from('categories')
      .select('id, name')
      .eq('user_id', userId)
      .ilike('name', cleanName)
      .limit(1);

    if (checkErr) throw checkErr;
    if (existing && existing.length > 0) {
      throw new Error(`Category "${existing[0].name}" already exists.`);
    }

    const { data: created, error: insErr } = await supabase
      .from('categories')
      .insert({
        user_id: userId,
        name: cleanName,
        description: description?.trim() || null,
      })
      .select('id, name, description, created_at')
      .single();

    if (insErr) {
      if (insErr.code === '23505') {
        throw new Error(`Category "${cleanName}" already exists.`);
      }
      throw insErr;
    }

    return {
      id: Number(created.id),
      name: created.name,
      description: created.description,
      resourceCount: 0,
      createdAt: created.created_at,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    dbError('create category', error);
  }
}

export async function updateCategory(
  supabase: SupabaseClient,
  userId: string,
  categoryId: number,
  updates: { name?: string; description?: string | null }
): Promise<CategoryDTO | null> {
  try {
    const { data: existing, error: findErr } = await supabase
      .from('categories')
      .select('id, name, description, created_at')
      .eq('id', categoryId)
      .eq('user_id', userId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!existing) return null;

    const cleanName = updates.name?.trim();
    if (cleanName && cleanName.toLowerCase() !== existing.name.toLowerCase()) {
      const { data: conflict, error: confErr } = await supabase
        .from('categories')
        .select('id')
        .eq('user_id', userId)
        .ilike('name', cleanName)
        .limit(1);
      if (confErr) throw confErr;
      if (conflict && conflict.length > 0) {
        throw new Error(`Category "${cleanName}" already exists.`);
      }
    }

    const patch: Record<string, unknown> = {};
    if (cleanName) patch.name = cleanName;
    if (updates.description !== undefined) patch.description = updates.description?.trim() || null;

    const { data: updated, error: updErr } = await supabase
      .from('categories')
      .update(patch)
      .eq('id', categoryId)
      .eq('user_id', userId)
      .select('id, name, description, created_at')
      .single();

    if (updErr) throw updErr;

    const { count } = await supabase
      .from('resource_categories')
      .select('resource_id', { count: 'exact', head: true })
      .eq('category_id', categoryId)
      .eq('user_id', userId);

    return {
      id: Number(updated.id),
      name: updated.name,
      description: updated.description,
      resourceCount: count ?? 0,
      createdAt: updated.created_at,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    dbError('update category', error);
  }
}

export async function deleteCategory(
  supabase: SupabaseClient,
  userId: string,
  categoryId: number
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('categories')
      .delete()
      .eq('id', categoryId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  } catch (error) {
    dbError('delete category', error);
  }
}

async function hydrateResources(
  supabase: SupabaseClient,
  userId: string,
  rows: ResourceRow[]
): Promise<ResourceDTO[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => Number(r.id));

  const [catLinksRes, tagLinksRes, embRes, attRes] = await Promise.all([
    supabase
      .from('resource_categories')
      .select('resource_id, category_id')
      .eq('user_id', userId)
      .in('resource_id', ids),
    supabase
      .from('resource_tags')
      .select('resource_id, tag_id')
      .eq('user_id', userId)
      .in('resource_id', ids),
    supabase
      .from('resource_embeddings')
      .select('resource_id')
      .eq('user_id', userId)
      .in('resource_id', ids),
    supabase
      .from('resource_attachments')
      .select('id, resource_id, user_id, file_name, file_type, file_size, storage_path, created_at')
      .eq('user_id', userId)
      .in('resource_id', ids)
      .order('created_at', { ascending: true }),
  ]);

  if (catLinksRes.error) throw catLinksRes.error;
  if (tagLinksRes.error) throw tagLinksRes.error;
  if (embRes.error) throw embRes.error;
  if (attRes.error) throw attRes.error;

  const neededCatIds = Array.from(
    new Set((catLinksRes.data ?? []).map((link) => Number(link.category_id)))
  );
  const neededTagIds = Array.from(
    new Set((tagLinksRes.data ?? []).map((link) => Number(link.tag_id)))
  );

  const [catsRes, tagsRes] = await Promise.all([
    neededCatIds.length > 0
      ? supabase
          .from('categories')
          .select('id, name')
          .eq('user_id', userId)
          .in('id', neededCatIds)
      : Promise.resolve({ data: [] as { id: number; name: string }[], error: null }),
    neededTagIds.length > 0
      ? supabase
          .from('tags')
          .select('id, name')
          .eq('user_id', userId)
          .in('id', neededTagIds)
      : Promise.resolve({ data: [] as { id: number; name: string }[], error: null }),
  ]);

  if (catsRes.error) throw catsRes.error;
  if (tagsRes.error) throw tagsRes.error;

  const catNameById = new Map<number, string>();
  for (const c of catsRes.data ?? []) {
    catNameById.set(Number(c.id), c.name);
  }

  const tagNameById = new Map<number, string>();
  for (const t of tagsRes.data ?? []) {
    tagNameById.set(Number(t.id), t.name);
  }

  const catsByRes = new Map<number, { id: number; name: string }[]>();
  for (const link of catLinksRes.data ?? []) {
    const resId = Number(link.resource_id);
    const catId = Number(link.category_id);
    const name = catNameById.get(catId);
    if (!name) continue;
    const list = catsByRes.get(resId) ?? [];
    list.push({ id: catId, name });
    catsByRes.set(resId, list);
  }

  const tagsByRes = new Map<number, { id: number; name: string }[]>();
  for (const link of tagLinksRes.data ?? []) {
    const resId = Number(link.resource_id);
    const tagId = Number(link.tag_id);
    const name = tagNameById.get(tagId);
    if (!name) continue;
    const list = tagsByRes.get(resId) ?? [];
    list.push({ id: tagId, name });
    tagsByRes.set(resId, list);
  }

  const embeddedIds = new Set((embRes.data ?? []).map((e) => Number(e.resource_id)));

  const attachmentsByRes = new Map<number, AttachmentDTO[]>();
  for (const att of (attRes.data ?? []) as AttachmentRow[]) {
    const resId = Number(att.resource_id);
    const list = attachmentsByRes.get(resId) ?? [];
    list.push(toAttachmentDTO(att));
    attachmentsByRes.set(resId, list);
  }

  return rows.map((r) => {
    const id = Number(r.id);
    const resAttachments = attachmentsByRes.get(id) ?? [];
    return {
      id,
      url: r.url,
      relatedUrl: r.related_url ?? null,
      normalizedUrl: r.normalized_url,
      title: r.title,
      description: r.description ?? '',
      domain: r.domain,
      resourceType: r.resource_type as ResourceType,
      personalNotes: r.personal_notes ?? '',
      isFavourite: Boolean(r.is_favourite),
      metadata: r.metadata ?? {},
      categories: (catsByRes.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      tags: (tagsByRes.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      attachments: resAttachments,
      attachmentCount: resAttachments.length,
      hasEmbedding: embeddedIds.has(id),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export interface ListResourcesParams {
  supabase: SupabaseClient;
  userId: string;
  q?: string;
  categoryId?: number;
  resourceType?: ResourceType;
  favouriteOnly?: boolean;
  sort?: 'newest' | 'oldest' | 'alpha';
  limit?: number;
  offset?: number;
}

export async function listResources(
  params: ListResourcesParams
): Promise<{ items: ResourceDTO[]; total: number }> {
  const { supabase, userId } = params;
  try {
    let categoryFilterIds: number[] | null = null;
    if (params.categoryId) {
      const { data: catLinks, error: catErr } = await supabase
        .from('resource_categories')
        .select('resource_id')
        .eq('user_id', userId)
        .eq('category_id', params.categoryId);
      if (catErr) throw catErr;
      categoryFilterIds = (catLinks ?? []).map((m) => Number(m.resource_id));
      if (categoryFilterIds.length === 0) {
        return { items: [], total: 0 };
      }
    }

    let query = supabase
      .from('resources')
      .select(
        'id, user_id, url, related_url, normalized_url, title, description, domain, resource_type, personal_notes, is_favourite, metadata, created_at, updated_at',
        { count: 'exact' }
      )
      .eq('user_id', userId);

    if (params.favouriteOnly) {
      query = query.eq('is_favourite', true);
    }

    if (params.resourceType) {
      query = query.eq('resource_type', params.resourceType);
    }

    if (categoryFilterIds) {
      query = query.in('id', categoryFilterIds);
    }

    const queryText = params.q?.trim();
    if (queryText) {
      const safe = sanitizeIlikePattern(queryText);
      if (safe) {
        const pattern = `%${safe}%`;

        // Find resources matching by tag or category name
        const [matchingTagsRes, matchingCatsRes] = await Promise.all([
          supabase.from('tags').select('id').eq('user_id', userId).ilike('name', pattern),
          supabase.from('categories').select('id').eq('user_id', userId).ilike('name', pattern),
        ]);

        const matchedTagIds = (matchingTagsRes.data ?? []).map((t) => Number(t.id));
        const matchedCatIds = (matchingCatsRes.data ?? []).map((c) => Number(c.id));

        const relatedResIds = new Set<number>();
        if (matchedTagIds.length > 0) {
          const { data: rt } = await supabase
            .from('resource_tags')
            .select('resource_id')
            .eq('user_id', userId)
            .in('tag_id', matchedTagIds);
          for (const row of rt ?? []) relatedResIds.add(Number(row.resource_id));
        }
        if (matchedCatIds.length > 0) {
          const { data: rc } = await supabase
            .from('resource_categories')
            .select('resource_id')
            .eq('user_id', userId)
            .in('category_id', matchedCatIds);
          for (const row of rc ?? []) relatedResIds.add(Number(row.resource_id));
        }

        const orFilters = [
          `title.ilike.${pattern}`,
          `description.ilike.${pattern}`,
          `domain.ilike.${pattern}`,
          `url.ilike.${pattern}`,
          `personal_notes.ilike.${pattern}`,
        ];

        if (relatedResIds.size > 0) {
          orFilters.push(`id.in.(${Array.from(relatedResIds).join(',')})`);
        }

        query = query.or(orFilters.join(','));
      }
    }

    if (params.sort === 'oldest') {
      query = query.order('created_at', { ascending: true }).order('id', { ascending: true });
    } else if (params.sort === 'alpha') {
      query = query.order('title', { ascending: true }).order('id', { ascending: true });
    } else {
      // created_at can have identical values for resources saved close together.
      // Use the monotonically increasing row ID as a deterministic tie-breaker,
      // so the latest saved item always wins the first page.
      query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
    }

    const limit = Math.min(Math.max(params.limit ?? 100, 1), 500);
    const offset = Math.max(params.offset ?? 0, 0);
    query = query.range(offset, offset + limit - 1);

    const { data: rows, count, error } = await query;
    if (error) throw error;

    const items = await hydrateResources(supabase, userId, (rows ?? []) as ResourceRow[]);
    return { items, total: count ?? items.length };
  } catch (error) {
    dbError('list resources', error);
  }
}

export async function getResourceById(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number
): Promise<ResourceDTO | null> {
  try {
    const { data, error } = await supabase
      .from('resources')
      .select(
        'id, user_id, url, related_url, normalized_url, title, description, domain, resource_type, personal_notes, is_favourite, metadata, created_at, updated_at'
      )
      .eq('id', resourceId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    const hydrated = await hydrateResources(supabase, userId, [data as ResourceRow]);
    return hydrated[0] ?? null;
  } catch (error) {
    dbError('fetch resource', error);
  }
}

export async function findDuplicateResourceByUrl(
  supabase: SupabaseClient,
  userId: string,
  normalizedUrl: string,
  excludeResourceId?: number
): Promise<{ id: number; title: string; createdAt: string } | null> {
  try {
    const { data, error } = await supabase
      .from('resources')
      .select('id, title, created_at')
      .eq('user_id', userId)
      .eq('normalized_url', normalizedUrl)
      .limit(2);

    if (error) throw error;
    const match = (data ?? []).find((r) => Number(r.id) !== excludeResourceId);
    if (!match) return null;
    return {
      id: Number(match.id),
      title: match.title,
      createdAt: match.created_at,
    };
  } catch (error) {
    dbError('check duplicate URL', error);
  }
}

async function syncResourceRelations(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number,
  categoryIds: number[],
  tagNames: string[]
): Promise<void> {
  // 1. Sync categories (RLS + explicit user filter ensures only owned categories are linked)
  const { error: delCatErr } = await supabase
    .from('resource_categories')
    .delete()
    .eq('resource_id', resourceId)
    .eq('user_id', userId);
  if (delCatErr) throw delCatErr;

  if (categoryIds.length > 0) {
    const uniqueCatIds = Array.from(new Set(categoryIds));
    const { data: ownedCats, error: catLookupErr } = await supabase
      .from('categories')
      .select('id')
      .eq('user_id', userId)
      .in('id', uniqueCatIds);
    if (catLookupErr) throw catLookupErr;

    if (ownedCats && ownedCats.length > 0) {
      const { error: insCatErr } = await supabase.from('resource_categories').upsert(
        ownedCats.map((c) => ({
          resource_id: resourceId,
          category_id: Number(c.id),
          user_id: userId,
        })),
        { onConflict: 'resource_id,category_id', ignoreDuplicates: true }
      );
      if (insCatErr) throw insCatErr;
    }
  }

  // 2. Sync tags
  const { error: delTagErr } = await supabase
    .from('resource_tags')
    .delete()
    .eq('resource_id', resourceId)
    .eq('user_id', userId);
  if (delTagErr) throw delTagErr;

  const cleanTags = Array.from(
    new Set(
      tagNames
        .map((t) => t.trim().toLowerCase().slice(0, 40))
        .filter((t) => t.length > 0)
    )
  ).slice(0, 15);

  if (cleanTags.length > 0) {
    const { error: upsertTagsErr } = await supabase.from('tags').upsert(
      cleanTags.map((name) => ({ user_id: userId, name })),
      { onConflict: 'user_id,name', ignoreDuplicates: true }
    );
    if (upsertTagsErr) throw upsertTagsErr;

    const { data: resolvedTags, error: tagLookupErr } = await supabase
      .from('tags')
      .select('id')
      .eq('user_id', userId)
      .in('name', cleanTags);
    if (tagLookupErr) throw tagLookupErr;

    if (resolvedTags && resolvedTags.length > 0) {
      const { error: insTagErr } = await supabase.from('resource_tags').upsert(
        resolvedTags.map((t) => ({
          resource_id: resourceId,
          tag_id: Number(t.id),
          user_id: userId,
        })),
        { onConflict: 'resource_id,tag_id', ignoreDuplicates: true }
      );
      if (insTagErr) throw insTagErr;
    }
  }
}

export interface SaveResourceInput {
  url: string;
  relatedUrl?: string | null;
  normalizedUrl: string;
  domain: string;
  title: string;
  description: string;
  resourceType: ResourceType;
  personalNotes: string;
  isFavourite: boolean;
  categoryIds: number[];
  tags: string[];
  metadata?: Record<string, unknown>;
}

export async function createResource(
  supabase: SupabaseClient,
  userId: string,
  input: SaveResourceInput
): Promise<ResourceDTO> {
  try {
    const { data: created, error } = await supabase
      .from('resources')
      .insert({
        user_id: userId,
        url: input.url,
        related_url: input.relatedUrl?.trim() || null,
        normalized_url: input.normalizedUrl,
        domain: input.domain,
        title: input.title.trim(),
        description: input.description.trim(),
        resource_type: input.resourceType,
        personal_notes: input.personalNotes.trim(),
        is_favourite: input.isFavourite,
        metadata: input.metadata ?? {},
      })
      .select(
        'id, user_id, url, related_url, normalized_url, title, description, domain, resource_type, personal_notes, is_favourite, metadata, created_at, updated_at'
      )
      .single();

    if (error) throw error;

    await syncResourceRelations(supabase, userId, Number(created.id), input.categoryIds, input.tags);
    const hydrated = await hydrateResources(supabase, userId, [created as ResourceRow]);
    return hydrated[0];
  } catch (error) {
    dbError('create resource', error);
  }
}

export async function updateResource(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number,
  input: Partial<SaveResourceInput>
): Promise<ResourceDTO | null> {
  try {
    const { data: existing, error: findErr } = await supabase
      .from('resources')
      .select(
        'id, user_id, url, related_url, normalized_url, title, description, domain, resource_type, personal_notes, is_favourite, metadata, created_at, updated_at'
      )
      .eq('id', resourceId)
      .eq('user_id', userId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!existing) return null;

    const patch: Record<string, unknown> = {};
    if (input.url !== undefined) patch.url = input.url;
    if (input.relatedUrl !== undefined) patch.related_url = input.relatedUrl?.trim() || null;
    if (input.normalizedUrl !== undefined) patch.normalized_url = input.normalizedUrl;
    if (input.domain !== undefined) patch.domain = input.domain;
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.description !== undefined) patch.description = input.description.trim();
    if (input.resourceType !== undefined) patch.resource_type = input.resourceType;
    if (input.personalNotes !== undefined) patch.personal_notes = input.personalNotes.trim();
    if (input.isFavourite !== undefined) patch.is_favourite = input.isFavourite;
    if (input.metadata !== undefined) patch.metadata = input.metadata;

    let updatedRow = existing as ResourceRow;
    if (Object.keys(patch).length > 0) {
      const { data: updated, error: updErr } = await supabase
        .from('resources')
        .update(patch)
        .eq('id', resourceId)
        .eq('user_id', userId)
        .select(
          'id, user_id, url, related_url, normalized_url, title, description, domain, resource_type, personal_notes, is_favourite, metadata, created_at, updated_at'
        )
        .single();
      if (updErr) throw updErr;
      updatedRow = updated as ResourceRow;
    }

    if (input.categoryIds !== undefined || input.tags !== undefined) {
      const current = await hydrateResources(supabase, userId, [existing as ResourceRow]);
      const nextCatIds = input.categoryIds ?? current[0].categories.map((c) => c.id);
      const nextTags = input.tags ?? current[0].tags.map((t) => t.name);
      await syncResourceRelations(supabase, userId, resourceId, nextCatIds, nextTags);
    }

    const hydrated = await hydrateResources(supabase, userId, [updatedRow]);
    return hydrated[0];
  } catch (error) {
    dbError('update resource', error);
  }
}

export async function deleteResource(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('resources')
      .delete()
      .eq('id', resourceId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  } catch (error) {
    dbError('delete resource', error);
  }
}

function toPgVectorLiteral(embedding: number[]): string {
  const safe = embedding.map((n) => (Number.isFinite(n) ? Number(n) : 0));
  return `[${safe.join(',')}]`;
}

export async function upsertResourceEmbedding(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number,
  provider: AIProviderId,
  model: string,
  embedding: number[]
): Promise<void> {
  try {
    const { error } = await supabase.from('resource_embeddings').upsert(
      {
        resource_id: resourceId,
        user_id: userId,
        provider,
        model,
        embedding: toPgVectorLiteral(embedding),
      },
      { onConflict: 'resource_id' }
    );
    if (error) {
      console.error('Failed to persist resource embedding:', error);
    }
  } catch (error) {
    console.error('Failed to persist resource embedding:', error);
  }
}

export async function searchByVectorSimilarity(
  supabase: SupabaseClient,
  provider: AIProviderId,
  queryEmbedding: number[],
  limit = 16
): Promise<{ resourceId: number; similarity: number }[]> {
  try {
    const { data, error } = await supabase.rpc('match_resource_embeddings', {
      query_embedding: toPgVectorLiteral(queryEmbedding),
      match_provider: provider,
      match_count: limit,
    });

    if (error) {
      console.error('Vector similarity RPC failed, falling back to keyword search:', error.message);
      return [];
    }

    return ((data ?? []) as { resource_id: number; similarity: number }[]).map((r) => ({
      resourceId: Number(r.resource_id),
      similarity: Number(r.similarity ?? 0),
    }));
  } catch (error) {
    console.error('Vector similarity search failed, falling back to keyword search:', error);
    return [];
  }
}


export async function getAIUsageDTO(
  supabase: SupabaseClient,
  userId: string
): Promise<AIUsageDTO> {
  try {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('ai_usage_events')
      .select('id, provider, model, action, status, duration_ms, created_at')
      .eq('user_id', userId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (error) throw error;

    const events: AIUsageEventDTO[] = (data ?? []).map((row) => ({
      id: Number(row.id),
      provider: row.provider as AIProviderId,
      model: String(row.model),
      action: row.action as AIUsageEventDTO['action'],
      status: row.status as AIUsageEventDTO['status'],
      durationMs: Number(row.duration_ms ?? 0),
      createdAt: String(row.created_at),
    }));

    const aggregate = (keyFor: (event: AIUsageEventDTO) => string) => {
      const groups = new Map<string, AIUsageGroupDTO>();
      for (const event of events) {
        const key = keyFor(event);
        const group = groups.get(key) ?? {
          provider: event.provider,
          ...(key.includes('::') ? { model: event.model } : {}),
          requests: 0,
          successes: 0,
          failures: 0,
          lastUsed: event.createdAt,
        };
        group.requests++;
        if (event.status === 'success') group.successes++;
        else group.failures++;
        if (!group.lastUsed || event.createdAt > group.lastUsed) group.lastUsed = event.createdAt;
        groups.set(key, group);
      }
      return [...groups.values()].sort((a, b) => b.requests - a.requests);
    };

    const successfulRequests = events.filter((event) => event.status === 'success').length;
    const failedRequests = events.length - successfulRequests;
    return {
      rangeDays: 30,
      totalRequests: events.length,
      successfulRequests,
      failedRequests,
      successRate: events.length ? Math.round((successfulRequests / events.length) * 100) : 0,
      byProvider: aggregate((event) => event.provider),
      byModel: aggregate((event) => `${event.provider}::${event.model}`),
      recent: events.slice(0, 25),
    };
  } catch (error) {
    dbError('load AI usage', error);
  }
}

export async function getAISettingsDTO(
  supabase: SupabaseClient,
  userId: string
): Promise<AISettingsDTO> {
  try {
    const [rowRes, indexedRes, totalRes] = await Promise.all([
      supabase
        .from('ai_settings')
        .select('provider, selected_model, encrypted_api_key, key_hint, use_workspace_key, base_url')
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('resource_embeddings')
        .select('resource_id', { count: 'exact', head: true })
        .eq('user_id', userId),
      supabase.from('resources').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    ]);

    if (rowRes.error) throw rowRes.error;
    const row = rowRes.data;

    const workspaceKeyAvailable = isWorkspaceGeminiAvailable();
    const provider: AIProviderId = row?.provider === 'openai' || row?.provider === 'other' ? row.provider : 'gemini';
    const selectedModel = row?.selected_model || AI_PROVIDERS[provider].models[0]?.id || '';
    const hasCustomKey = Boolean(row?.encrypted_api_key);
    const useWorkspaceKey = Boolean(
      row?.use_workspace_key && provider === 'gemini' && workspaceKeyAvailable
    );

    return {
      configured: hasCustomKey || useWorkspaceKey,
      provider,
      selectedModel,
      hasCustomKey,
      keyHint: row?.key_hint ?? null,
      useWorkspaceKey,
      workspaceKeyAvailable,
      baseUrl: row?.base_url ?? null,
      encryptionConfigured: isEncryptionSecretConfigured(),
      indexedCount: indexedRes.count ?? 0,
      totalResourceCount: totalRes.count ?? 0,
    };
  } catch (error) {
    dbError('load AI settings', error);
  }
}

export async function saveAISettings(
  supabase: SupabaseClient,
  userId: string,
  input: {
    provider: AIProviderId;
    selectedModel: string;
    apiKey?: string;
    useWorkspaceKey?: boolean;
    baseUrl?: string;
  }
): Promise<AISettingsDTO> {
  try {
    const { data: existing, error: findErr } = await supabase
      .from('ai_settings')
      .select('provider, encrypted_api_key, key_hint, use_workspace_key, base_url')
      .eq('user_id', userId)
      .maybeSingle();

    if (findErr) throw findErr;

    const providerChanged = Boolean(existing && existing.provider !== input.provider);
    let encryptedApiKey = providerChanged ? null : existing?.encrypted_api_key ?? null;
    let keyHint = providerChanged ? null : existing?.key_hint ?? null;
    let useWorkspaceKey =
      input.provider === 'gemini'
        ? input.useWorkspaceKey ?? (providerChanged ? false : existing?.use_workspace_key ?? false)
        : false;

    if (input.apiKey && input.apiKey.trim().length > 0) {
      encryptedApiKey = encryptApiKey(input.apiKey.trim());
      keyHint = maskApiKey(input.apiKey.trim());
      useWorkspaceKey = false;
    }

    const { error: upsertErr } = await supabase.from('ai_settings').upsert(
      {
        user_id: userId,
        provider: input.provider,
        selected_model: input.selectedModel,
        encrypted_api_key: encryptedApiKey,
        key_hint: keyHint,
        use_workspace_key: useWorkspaceKey,
        base_url: input.provider === 'other' ? input.baseUrl?.trim() || null : null,
      },
      { onConflict: 'user_id' }
    );

    if (upsertErr) throw upsertErr;
    return await getAISettingsDTO(supabase, userId);
  } catch (error) {
    dbError('save AI settings', error);
  }
}

export async function removeAIKey(
  supabase: SupabaseClient,
  userId: string
): Promise<AISettingsDTO> {
  try {
    const { error } = await supabase
      .from('ai_settings')
      .update({
        encrypted_api_key: null,
        key_hint: null,
        use_workspace_key: false,
      })
      .eq('user_id', userId);

    if (error) throw error;
    return await getAISettingsDTO(supabase, userId);
  } catch (error) {
    dbError('remove AI key', error);
  }
}

export async function listAllUserTags(
  supabase: SupabaseClient,
  userId: string
): Promise<{ id: number; name: string }[]> {
  try {
    const { data, error } = await supabase
      .from('tags')
      .select('id, name')
      .eq('user_id', userId)
      .order('name', { ascending: true });
    if (error) throw error;
    return (data ?? []).map((t) => ({ id: Number(t.id), name: t.name }));
  } catch (error) {
    dbError('list tags', error);
  }
}

// ── File Attachments ────────────────────────────────────────────────────────

export async function verifyResourceOwnership(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('resources')
      .select('id')
      .eq('id', resourceId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  } catch (error) {
    dbError('verify resource ownership', error);
  }
}

export async function listResourceAttachments(
  supabase: SupabaseClient,
  userId: string,
  resourceId: number
): Promise<AttachmentDTO[]> {
  try {
    const { data, error } = await supabase
      .from('resource_attachments')
      .select('id, resource_id, user_id, file_name, file_type, file_size, storage_path, created_at')
      .eq('resource_id', resourceId)
      .eq('user_id', userId)
      .order('created_at', { ascending: true });

    if (error) throw error;
    return ((data ?? []) as AttachmentRow[]).map(toAttachmentDTO);
  } catch (error) {
    dbError('list resource attachments', error);
  }
}

export async function createAttachmentRecord(
  supabase: SupabaseClient,
  userId: string,
  input: {
    resourceId: number;
    fileName: string;
    fileType: string;
    fileSize: number;
    storagePath: string;
  }
): Promise<AttachmentDTO> {
  try {
    const { data, error } = await supabase
      .from('resource_attachments')
      .insert({
        resource_id: input.resourceId,
        user_id: userId,
        file_name: input.fileName,
        file_type: input.fileType,
        file_size: input.fileSize,
        storage_path: input.storagePath,
      })
      .select('id, resource_id, user_id, file_name, file_type, file_size, storage_path, created_at')
      .single();

    if (error) throw error;
    return toAttachmentDTO(data as AttachmentRow);
  } catch (error) {
    dbError('save attachment metadata', error);
  }
}

export async function getAttachmentById(
  supabase: SupabaseClient,
  userId: string,
  attachmentId: number
): Promise<AttachmentDTO | null> {
  try {
    const { data, error } = await supabase
      .from('resource_attachments')
      .select('id, resource_id, user_id, file_name, file_type, file_size, storage_path, created_at')
      .eq('id', attachmentId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    return data ? toAttachmentDTO(data as AttachmentRow) : null;
  } catch (error) {
    dbError('load attachment', error);
  }
}

export async function deleteAttachmentRecord(
  supabase: SupabaseClient,
  userId: string,
  attachmentId: number
): Promise<AttachmentDTO | null> {
  try {
    const { data, error } = await supabase
      .from('resource_attachments')
      .delete()
      .eq('id', attachmentId)
      .eq('user_id', userId)
      .select('id, resource_id, user_id, file_name, file_type, file_size, storage_path, created_at')
      .maybeSingle();

    if (error) throw error;
    return data ? toAttachmentDTO(data as AttachmentRow) : null;
  } catch (error) {
    dbError('delete attachment', error);
  }
}

export async function listUserAttachmentStoragePaths(
  supabase: SupabaseClient,
  userId: string,
  resourceId?: number
): Promise<string[]> {
  try {
    let query = supabase
      .from('resource_attachments')
      .select('storage_path')
      .eq('user_id', userId);

    if (resourceId !== undefined) {
      query = query.eq('resource_id', resourceId);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []).map((r) => r.storage_path);
  } catch (error) {
    dbError('list stored attachment paths', error);
  }
}
