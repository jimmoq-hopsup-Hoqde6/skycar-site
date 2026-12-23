import { lessonsHandler } from '@/server/quoting/lessons-http.mjs';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = lessonsHandler({ key: process.env.QUOTING_SERVICE_KEY, connect: createSupabaseTrustedServerClient });
