import { twoStepApi } from "@/server/auth/routes";

export const dynamic = "force-dynamic";
export const GET = twoStepApi.state;
export const POST = twoStepApi.start;
export const PUT = twoStepApi.check;
