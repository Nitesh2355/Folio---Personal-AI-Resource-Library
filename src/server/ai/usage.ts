import type { SupabaseClient } from '@supabase/supabase-js';
import type { AIProviderId } from '../../shared/types.ts';

export type AIUsageAction = 'metadata' | 'discover' | 'embedding' | 'connection_test';

export async function trackAIUsage<T>(
  supabase: SupabaseClient,
  userId: string,
  details: { provider: AIProviderId; model: string; action: AIUsageAction },
  operation: () => Promise<T>
): Promise<T> {
  const startedAt = Date.now();
  let status: 'success' | 'error' = 'success';
  try {
    const result = await operation();
    if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
      status = 'error';
    }
    return result;
  } catch (error) {
    status = 'error';
    throw error;
  } finally {
    const durationMs = Math.max(0, Date.now() - startedAt);
    try {
      const { error } = await supabase.from('ai_usage_events').insert({
        user_id: userId,
        provider: details.provider,
        model: details.model,
        action: details.action,
        status,
        duration_ms: durationMs,
      });
      if (error) console.warn('Could not record AI usage event:', error.message);
    } catch (error) {
      // Usage telemetry must never break the user's AI workflow.
      console.warn('Could not record AI usage event:', error);
    }
  }
}
