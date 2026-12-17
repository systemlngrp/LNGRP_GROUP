import { MasterHeader } from "../components/MasterHeader";

// Sales Analysis (owner, 17-Dec-2026): empty page for now; reports are added one by one.
export function SalesAnalysis() {
  return (
    <div className="space-y-3">
      <MasterHeader title="Sales Analysis" />
      <div className="rounded border-2 border-black bg-white p-6 text-center text-sm font-bold text-black">No reports added yet.</div>
    </div>
  );
}
