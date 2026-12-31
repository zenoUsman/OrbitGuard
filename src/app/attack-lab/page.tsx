import { AttackLabClient } from "@/components/AttackLabClient";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default function AttackLabPage() {
  return <AttackLabClient initialSnapshot={buildSnapshot()} />;
}
