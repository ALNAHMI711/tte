import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

// Use inert placeholders when configuration is absent so module loading does
// not crash before the UI can explain which environment variables are missing.
// The app does not render data sections in that state.
export const supabase = createClient(
  supabaseUrl || 'https://example.invalid',
  supabaseAnonKey || 'missing-anon-key',
);
