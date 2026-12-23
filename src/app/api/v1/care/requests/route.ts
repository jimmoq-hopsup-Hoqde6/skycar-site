import { kickJobDispatch } from "@/server/care/job-dispatch-run";
import { careApi } from "@/server/care/repository";
export const dynamic = "force-dynamic";
export const GET = careApi.list;
export async function POST(request: Request) {
  const response = await careApi.submit(request);
  if (response.ok) {
    const { data } = await response.clone().json();
    kickJobDispatch(data.request.id);
  }
  return response;
}
