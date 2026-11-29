// One PDI for several jobs: when the same box (same ERP) is running on more than one job and
// none of them has passed PDI yet, the PDI Form lets the user tick those other jobs so the
// same PDI is saved on each of them.

type JobLike = { id?: unknown; erpCode?: unknown; masterErp?: unknown; itemId?: unknown; npdId?: unknown; status?: unknown; closeBy?: unknown };

const text = (value: unknown) => String(value ?? "").trim();
const erpOf = (job: JobLike) => text(job.erpCode || job.masterErp).toLowerCase();
const itemOf = (job: JobLike) => text(job.itemId || job.npdId).toLowerCase();

/**
 * Other open jobs of the same ERP as `primary` whose PDI has not passed (no PDI, pending or
 * failed). Cancelled and closed jobs are left out. Jobs without an ERP match on the item.
 */
export function pdiCompanionJobs<T extends JobLike>(primary: T | undefined, jobs: T[], statusOf: (jobId: string) => string | undefined): T[] {
  if (!primary) return [];
  const erp = erpOf(primary);
  const item = itemOf(primary);
  if (!erp && !item) return [];
  return jobs.filter((job) => {
    if (text(job.id) === text(primary.id)) return false;
    if (text(job.status) === "Cancelled" || text(job.closeBy).toLowerCase() === "yes") return false;
    const same = erp ? erpOf(job) === erp : itemOf(job) === item;
    return same && statusOf(text(job.id)) !== "PASS";
  });
}
