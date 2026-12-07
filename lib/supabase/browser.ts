"use client"

import { createBrowserClient } from "@supabase/ssr"

// Browser client: only used by the sign-in page to sign in and out.
export function createBrowserSupabase() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
}
