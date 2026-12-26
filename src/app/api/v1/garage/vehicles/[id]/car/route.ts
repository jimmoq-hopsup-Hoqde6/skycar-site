import { handleGarageCar } from '@/server/garage/handler';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) { return handleGarageCar(request, 'read', (await context.params).id); }
export async function POST(request: Request, context: Context) { return handleGarageCar(request, 'change', (await context.params).id); }
