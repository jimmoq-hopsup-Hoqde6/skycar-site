import {journeyAccess,journeyPhoto,customerPhotoVisible,type PhotoSet} from '@/server/care/journey/repository';
import {journeyBoundary,JourneyError} from '@/server/care/journey/http';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string;slot:string}>}){return journeyBoundary(async()=>{
 const{id,slot}=await params;if(!/^(?:[1-9]|[12][0-9]|3[0-6])$/.test(slot))throw new JourneyError('NOT_FOUND');
 const access=await journeyAccess(request,id);const kind=new URL(request.url).searchParams.get('kind');const set:PhotoSet=kind==='completion'||kind==='arrival'?kind:'request';await customerPhotoVisible(access,set);const photo=await journeyPhoto(access,Number(slot),set);
 return new Response(new Uint8Array(photo.bytes),{headers:{'Content-Type':photo.mime,'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff','X-Skycar-Account':access.account}});
});}
