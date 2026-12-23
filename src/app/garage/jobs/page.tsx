import { connection } from "next/server";
import { MyJobs } from "@/features/care/my-jobs";
import { referralsOn } from "@/server/referrals/settings.mjs";

export const metadata = { title: "My Jobs | Skycar" };

export default async function MyJobsPage() {
  await connection();
  return <MyJobs invite={referralsOn()} />;
}
