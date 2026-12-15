import { createClient } from '@supabase/supabase-js';
import { validateSupabaseConfig } from './config';

export const supabaseConfig = validateSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);
export const isSupabaseConfigured = supabaseConfig.errors.length === 0;

// Use inert placeholders when configuration is absent or invalid so module
// loading does not crash before the UI can explain what must be fixed. The
// app does not render data sections in that state.
export const supabase = createClient(
  isSupabaseConfigured ? supabaseConfig.url : 'https://example.invalid',
  isSupabaseConfigured ? supabaseConfig.anonKey : 'missing-anon-key',
);
