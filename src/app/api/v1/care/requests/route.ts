import { kickJobDispatch } from "@/server/care/job-dispatch-run";
import { careApi } from "@/server/care/repository";
import { alertStaff } from "@/server/notifications/run";
export const dynamic = "force-dynamic";
export const GET = careApi.list;
export async function POST(request: Request) {
  const response = await careApi.submit(request);
  if (response.ok) {
    const { data } = await response.clone().json();
    kickJobDispatch(data.request.id);
    // Staff hear about a new request once, not about a repeated submission.
    if (response.status === 201) alertStaff("new_request", data.request.id, request.headers.get("idempotency-key") ?? data.request.id);
  }
  return response;
}
