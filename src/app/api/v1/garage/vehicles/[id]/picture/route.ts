import { handleSamplePicture } from '@/server/garage/handler';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) { return handleSamplePicture((await context.params).id); }
