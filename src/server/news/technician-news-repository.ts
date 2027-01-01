import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createTechnicianNewsHandlers, newsFault } from './technician-news-http.mjs';

type Post = { kind: string; audience: string; areas: string[]; title: string; body: string; link: string | null; ends_on: string | null };

// The database checks the role for every call.
async function call(name: string, args: Record<string, unknown> = {}) {
  if (!featureEnabled('CARE')) throw newsFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw newsFault('UNAUTHENTICATED');
  if (name !== 'technician_news_read') await requireStaffStep(session);
  const account = auth.data.user.id;
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw newsFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account, data };
}

export const technicianNewsApi = createTechnicianNewsHandlers({
  read: () => call('technician_news_read'),
  list: async () => (await call('technician_news_list')).data,
  save: (id: string, post: Post) => call('technician_news_save', { p_id: id, p_kind: post.kind, p_audience: post.audience, p_areas: post.areas, p_title: post.title, p_body: post.body, p_link: post.link, p_ends_on: post.ends_on }),
  remove: (id: string) => call('technician_news_remove', { p_id: id }),
});
