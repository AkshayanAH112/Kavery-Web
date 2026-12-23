import type { Metadata } from "next";
import { PushComposer } from "@/components/console/PushComposer";
import { PageHeader } from "@/components/console/ui";
import { requireSession } from "@/lib/auth/guard";
import { getPushConsole } from "@/lib/push-schedules";

export const metadata: Metadata = { title: "Notifications" };

export default async function PushPage() {
  await requireSession("push.send");
  return (
    <div className="space-y-8">
      <PageHeader title="Notifications" description="Send a notification to topic subscribers or to the parents of selected KEDA students. Send it now or schedule it for later." />
      <PushComposer initial={await getPushConsole()} />
    </div>
  );
}
