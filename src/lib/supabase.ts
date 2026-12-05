import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const configuredSupabaseUrl = supabaseUrl;

export const isSupabaseConfigured =
  Boolean(supabaseUrl) &&
  Boolean(supabaseAnonKey) &&
  supabaseUrl.startsWith('https://') &&
  !supabaseAnonKey.includes('PASTE_YOUR') &&
  !supabaseAnonKey.includes('your-publishable');

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  }
);

/**
 * Ephemeral non-persisted client used during Institution Setup Wizard
 * and password verification so active sessions aren't overwritten.
 */
export function createEphemeralSupabaseClient(): SupabaseClient {
  return createClient(
    supabaseUrl || 'https://placeholder.supabase.co',
    supabaseAnonKey || 'placeholder-anon-key',
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }
  );
}

/**
 * Maps a portal username + college code to a valid Supabase Auth email.
 * If the user already typed an email containing '@', uses it directly.
 */
export function buildPortalAuthEmail(username: string, collegeCode: string): string {
  const trimmed = username.trim().toLowerCase();
  if (trimmed.includes('@')) {
    return trimmed;
  }
  const safeUser = trimmed.replace(/[^a-z0-9._-]/g, '_') || 'admin';
  const safeCode =
    collegeCode
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'college';
  return `${safeUser}@${safeCode}.acadmetrix.local`;
}
