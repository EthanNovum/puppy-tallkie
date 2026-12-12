import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "缺少 VITE_SUPABASE_URL 或 VITE_SUPABASE_ANON_KEY。请复制 .env.example 为 .env.local 并填入 Supabase 项目配置。",
  );
}

/**
 * Browser Supabase client.
 *
 * Only the anon key ever reaches the browser. The service_role key and the
 * LLM API key live in Supabase Edge Function secrets.
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
