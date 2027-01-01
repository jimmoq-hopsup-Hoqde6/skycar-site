import { technicianNewsApi } from '@/server/news/technician-news-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = technicianNewsApi.list;
export const POST = technicianNewsApi.change;
