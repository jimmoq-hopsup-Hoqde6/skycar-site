import { notFound } from "next/navigation";
import { repairPhotoBase } from "@/domain/quoting/demo";
import { RepairExample } from "@/features/quoting/repair-example";
import { getPublicEnvironment } from "@/server/env";

export const metadata = { title: "A real repair example | Skycar", robots: { index: false } };
export const dynamic = "force-dynamic";

export default function RepairExamplePage() {
  if (getPublicEnvironment() !== "demo") notFound();
  return <RepairExample photoBase={repairPhotoBase(process.env.DEMO_REPAIR_PHOTO_BASE_URL)}/>;
}
