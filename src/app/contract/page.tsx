import { ContractClient } from "@/components/ContractClient";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default function ContractPage() {
  return <ContractClient initialSnapshot={buildSnapshot()} />;
}
