export type SkycarEnvironment="demo"|"staging"|"production";
export function getPublicEnvironment():SkycarEnvironment{const value=process.env.SKYCAR_ENV??"demo";if(value==="demo"||value==="staging"||value==="production")return value;throw new Error("SKYCAR_ENV must be demo, staging or production")}
export function requireSupabasePublicConfig(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL;const publishableKey=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;if(!url||!publishableKey)throw new Error("Supabase public configuration is missing");return{url,publishableKey}}
export function requireSupabaseSecretConfig(){const{url}=requireSupabasePublicConfig();const secretKey=serverSecret(process.env.SUPABASE_SECRET_KEY);return{url,secretKey}}
export function featureEnabled(name:"ACCOUNTS"|"BUSINESS"|"GARAGE"|"CARE"|"BENEFITS"|"SELL"|"VOUCHERS"|"EXTRA_WORK"|"CLEANING_PRICES"|"CLEANING_PLANS"|"CHAT"|"CONTRACTORS"|"STAFF_TWO_STEP"|"REPAIR_PHOTOS"|"INVOICE_SENDING"){return process.env[`FEATURE_${name}`]==="true"}
import { serverSecret } from './supabase/secret-config.mjs';
