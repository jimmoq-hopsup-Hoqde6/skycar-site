import { careApi } from "@/server/care/repository";
import { alertStaff } from "@/server/notifications/run";
export const dynamic = "force-dynamic";
export const GET = careApi.list;
export async function POST(request: Request) {
  const response = await careApi.submit(request);
  if (response.status === 201) {
    const { data } = await response.clone().json();
    alertStaff("new_request", data.request.id, request.headers.get("idempotency-key") ?? data.request.id);
  }
  return response;
}
