import type { NextFunction, Response } from 'express';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
  createExpressSSRClient,
  createUserSupabaseClient,
  isSupabaseConfigured,
  type SessionRefreshedRequest,
} from '../server/supabase.ts';
import { DEFAULT_CATEGORIES } from '../shared/types.ts';

export interface ProfileRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  themePreference: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthRequest extends SessionRefreshedRequest {
  supabase?: SupabaseClient;
  supabaseUser?: User;
  accessToken?: string;
  profile?: ProfileRecord;
}

interface ProfileRow {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  theme_preference: string;
  created_at: string;
  updated_at: string;
}

const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;
const PROFILE_CACHE_MAX_ENTRIES = 1000;
const profileCache = new Map<string, { profile: ProfileRecord; expiresAt: number }>();

export function invalidateProfileCache(userId: string): void {
  profileCache.delete(userId);
}

function getCachedProfile(userId: string, expectedEmail: string): ProfileRecord | null {
  const entry = profileCache.get(userId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now() || entry.profile.email !== expectedEmail) {
    profileCache.delete(userId);
    return null;
  }
  return entry.profile;
}

function setCachedProfile(profile: ProfileRecord): void {
  if (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
    const oldestKey = profileCache.keys().next().value;
    if (oldestKey) profileCache.delete(oldestKey);
  }
  profileCache.set(profile.id, {
    profile,
    expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
  });
}

function mapProfileRow(row: ProfileRow): ProfileRecord {
  return {
    id: row.id,
    uid: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    themePreference: row.theme_preference || 'system',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ensureUserProfile(supabase: SupabaseClient, user: User): Promise<ProfileRecord> {
  const email = user.email || `${user.id}@user.local`;
  const cached = getCachedProfile(user.id, email);
  if (cached) {
    return cached;
  }

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const metaName =
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    null;
  const metaAvatar =
    (typeof meta.avatar_url === 'string' && meta.avatar_url.trim()) ||
    (typeof meta.picture === 'string' && meta.picture.trim()) ||
    null;

  const { data: existing, error: selectErr } = await supabase
    .from('profiles')
    .select('id, email, display_name, avatar_url, theme_preference, created_at, updated_at')
    .eq('id', user.id)
    .maybeSingle();

  if (selectErr) {
    throw new Error(`Profile lookup failed: ${selectErr.message}`);
  }

  if (existing) {
    const row = existing as ProfileRow;
    const needsSync =
      row.email !== email ||
      (metaName && !row.display_name) ||
      (metaAvatar && row.avatar_url !== metaAvatar);

    if (needsSync) {
      const { data: updated, error: updateErr } = await supabase
        .from('profiles')
        .update({
          email,
          display_name: row.display_name ?? metaName,
          avatar_url: metaAvatar ?? row.avatar_url,
        })
        .eq('id', user.id)
        .select('id, email, display_name, avatar_url, theme_preference, created_at, updated_at')
        .single();

      if (!updateErr && updated) {
        const mapped = mapProfileRow(updated as ProfileRow);
        setCachedProfile(mapped);
        return mapped;
      }
    }
    const mapped = mapProfileRow(row);
    setCachedProfile(mapped);
    return mapped;
  }

  const { data: created, error: insertErr } = await supabase
    .from('profiles')
    .upsert(
      {
        id: user.id,
        email,
        display_name: metaName,
        avatar_url: metaAvatar,
        theme_preference: 'system',
      },
      { onConflict: 'id' }
    )
    .select('id, email, display_name, avatar_url, theme_preference, created_at, updated_at')
    .single();

  if (insertErr || !created) {
    throw new Error(`Could not initialize user profile: ${insertErr?.message || 'Unknown error'}`);
  }

  // Ensure default starter categories exist if the DB trigger didn't run
  const { count } = await supabase
    .from('categories')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);

  if ((count ?? 0) === 0) {
    await supabase.from('categories').insert(
      DEFAULT_CATEGORIES.map((cat) => ({
        user_id: user.id,
        name: cat.name,
        description: cat.description,
      }))
    );
  }

  return mapProfileRow(created as ProfileRow);
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ') && !req.headers.cookie) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  if (!isSupabaseConfigured()) {
    return res.status(503).json({
      error:
        'Supabase is not configured on the server. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
    });
  }

  let supabase: SupabaseClient;
  let user: User | null = null;
  let accessToken: string | undefined;

  try {
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        return res.status(401).json({ error: 'Authentication token is missing.' });
      }
      supabase = createUserSupabaseClient(token);
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data.user) {
        return res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
      }
      user = data.user;
      accessToken = token;
    } else if (req.ssrSupabase && req.ssrUser) {
      // Reuse session already refreshed by supabaseSessionRefreshMiddleware
      supabase = req.ssrSupabase;
      user = req.ssrUser;
    } else {
      // SSR cookie-based authentication
      supabase = createExpressSSRClient(req, res);
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) {
        return res.status(401).json({ error: 'Authentication required. Please sign in.' });
      }
      user = data.user;
    }

    req.supabase = supabase;
    req.supabaseUser = user;
    req.accessToken = accessToken;
    req.profile = await ensureUserProfile(supabase, user);
    next();
  } catch (error) {
    console.error('Supabase authentication or profile sync failed:', error);
    const msg = error instanceof Error ? error.message : 'Authentication failed.';
    if (
      msg.includes('schema cache') ||
      (msg.includes('relation') && msg.includes('does not exist'))
    ) {
      return res.status(503).json({
        error:
          'Supabase database tables have not been created yet. Run the SQL migrations in supabase/migrations/ inside your Supabase SQL Editor.',
      });
    }
    return res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
  }
};
