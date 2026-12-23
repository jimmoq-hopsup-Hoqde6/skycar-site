import {createTechnicianHandlers} from '@/server/technician/http.mjs';
import {readTechnician,readTechnicianPhoto,technicianCommand} from '@/server/technician/repository';
import {kickJourneyNotifications} from '@/server/notifications/run';
import {closeExtraWorkCheckout} from '@/server/care/extra-work';
import {createSupabaseTrustedServerClient} from '@/server/supabase/server';
import {kickJobDispatch} from '@/server/care/job-dispatch-run';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  return createTechnicianHandlers({read:readTechnician,photo:readTechnicianPhoto}).detail(request,(await params).id);
}

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  const id=(await params).id;
  const response=await createTechnicianHandlers({read:readTechnician,photo:readTechnicianPhoto,command:technicianCommand}).command(request,id);
  if(response.ok){
    // A technician who declines is replaced by the next available one.
    const {data}=await response.clone().json();
    if(data.action==='decline')kickJobDispatch(id);else kickJourneyNotifications();
    if(data.action==='complete')await closeExtraWorkCheckout(createSupabaseTrustedServerClient(),id);
  }
  return response;
}
