import { filmResponse } from "@/server/films/how-it-works.mjs";
import { createSupabaseTrustedServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";
export async function GET() { return filmResponse({ env: process.env, client: createSupabaseTrustedServerClient }); }
