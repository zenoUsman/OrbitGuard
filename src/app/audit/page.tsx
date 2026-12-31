import { AuditClient } from "@/components/AuditClient";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default function AuditPage() {
  return <AuditClient initialSnapshot={buildSnapshot()} />;
}
