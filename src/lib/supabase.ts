import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

/** false when the two public settings are missing (shows a setup screen instead of crashing) */
export const isConfigured = Boolean(url && key)

// Only the PUBLIC key is used here. All protection is in the database (RLS + functions).
export const supabase = createClient(url || 'https://not-configured.invalid', key || 'not-configured', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  realtime: { params: { eventsPerSecond: 5 } },
})

export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'
export const DEMO_PASSWORD = import.meta.env.VITE_DEMO_PASSWORD ?? ''
export const DEMO_DOMAIN = '@spa-demo.test'
