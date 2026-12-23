import {createTechnicianHandlers} from '@/server/technician/http.mjs';
import {uploadTechnicianArrival} from '@/server/technician/repository';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 return createTechnicianHandlers({upload:uploadTechnicianArrival}).upload(request,(await params).id,'arrival');
}
