import { handleGarageCar } from '@/server/garage/handler';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handleGarageCar(request, 'document', (await context.params).id); }
