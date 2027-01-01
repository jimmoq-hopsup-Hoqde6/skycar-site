import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { requireSignInCode, technicianPhoneMode } from "@/server/auth/sign-in-code.mjs";
import { requireSupabasePublicConfig, requireSupabaseSecretConfig } from "@/server/env";
/** The signed-in person. A technician who hasn't entered the code from their text yet counts as signed out (docs/TECHNICIAN_PHONES.md). */
export async function createSupabaseServerClient(){return requireSignInCode(await createSupabaseSignInClient(),{mode:technicianPhoneMode,db:createSupabaseTrustedServerClient})}
/** Only for the sign-in pages themselves: also knows people who still have to enter their code. */
export async function createSupabaseSignInClient(){const cookieStore=await cookies();const{url,publishableKey}=requireSupabasePublicConfig();return createServerClient(url,publishableKey,{cookieOptions:{httpOnly:true,sameSite:"lax",secure:process.env.SKYCAR_ENV!=="demo"},cookies:{getAll(){return cookieStore.getAll()},setAll(cookiesToSet){try{cookiesToSet.forEach(({name,value,options})=>cookieStore.set(name,value,options))}catch{/* Server Components may be read-only. */}}}})}
export function createSupabaseTrustedServerClient(){const{url,secretKey}=requireSupabaseSecretConfig();return createClient(url,secretKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})}
