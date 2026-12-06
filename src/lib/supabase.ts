import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

/**
 * ON-DEVICE MODE: with no Supabase settings, the app runs its own database
 * inside the browser (src/local/engine.ts). Same database code and rules,
 * but the data stays on this one device. Add the two Supabase values to
 * switch to the shared online database — nothing else changes.
 */
export const LOCAL_MODE = !(url && key)

const engine = () => import('../local/engine')
if (LOCAL_MODE) void engine().then((m) => m.start()).catch(() => undefined)

const localFetch: typeof fetch = async (input, init) => (await engine()).handle(new Request(input, init))

// Only the PUBLIC key is used here. All protection is in the database (RLS + functions).
export const supabase = createClient(LOCAL_MODE ? 'http://on-device.local' : url!, LOCAL_MODE ? 'on-device' : key!, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !LOCAL_MODE },
  global: LOCAL_MODE ? { fetch: localFetch } : undefined,
  realtime: { params: { eventsPerSecond: 5 } },
})

/** Demo logins are shown in on-device mode, or when VITE_DEMO_MODE=true. */
export const DEMO_MODE = LOCAL_MODE || import.meta.env.VITE_DEMO_MODE === 'true'
export async function demoPassword(): Promise<string> {
  if (import.meta.env.VITE_DEMO_PASSWORD) return import.meta.env.VITE_DEMO_PASSWORD
  return LOCAL_MODE ? (await engine()).DEMO_PASSWORD : ''
}
export const DEMO_DOMAIN = '@spa-demo.test'

/** Leave documents: Supabase Storage online, the on-device database otherwise. */
export const localFiles = {
  save: async (path: string, file: File) => (await engine()).saveLocalFile(path, file),
  url: async (path: string) => (await engine()).localFileUrl(path),
  reset: async () => (await engine()).resetLocalDatabase(),
}
