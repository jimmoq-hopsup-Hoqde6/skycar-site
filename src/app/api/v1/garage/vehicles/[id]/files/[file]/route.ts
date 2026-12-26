import { handleGarageCar } from '@/server/garage/handler';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; file: string }> };

export async function GET(request: Request, context: Context) { const { id, file } = await context.params; return handleGarageCar(request, 'open', id, file); }
export async function DELETE(request: Request, context: Context) { const { id, file } = await context.params; return handleGarageCar(request, 'remove', id, file); }
