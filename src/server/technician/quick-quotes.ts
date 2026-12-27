import 'server-only';
import type {createSupabaseTrustedServerClient} from '@/server/supabase/server';
import {readJobEstimate} from '@/domain/quoting/job-estimate.mjs';
import {quickRequest} from '@/domain/technician/quick-quote.mjs';

type Job={id:string;kind:string;description:string;access:string};
/**
 * What a technician needs to answer each request in one tap (D-034). Only for jobs `care_technician_read` returned to them.
 * Undefined when it can't be read: the list then links to each job instead.
 */
export async function quickRequests(db:ReturnType<typeof createSupabaseTrustedServerClient>,expert:string,jobs:Job[]){
  const invited=jobs.filter(job=>job.access==='invited');if(!invited.length)return [];
  const ids=invited.map(job=>job.id);
  const [estimates,quotes]=await Promise.all([
    db.from('care_request_estimates').select('request_id,estimate').in('request_id',ids),
    db.from('care_reviewed_quotes').select('journey_id,scope_summary,technician_price_cents,expires_at').in('journey_id',ids)
      .eq('expert_id',expert).eq('status','issued').gt('expires_at',new Date().toISOString()),
  ]);
  if(estimates.error||quotes.error){console.error(JSON.stringify({event:'quick_quotes_unavailable'}));return undefined;}
  return invited.map(job=>{
    // Same rule as the job page: an unreadable estimate means the technician sets the price.
    let estimate=null;const saved=job.kind==='guest'?estimates.data.find(row=>row.request_id===job.id)?.estimate:null;
    if(saved)try{estimate=readJobEstimate(saved);}catch{console.error(JSON.stringify({event:'job_estimate_not_read'}));}
    return quickRequest(job,estimate,quotes.data.find(row=>row.journey_id===job.id));
  });
}
