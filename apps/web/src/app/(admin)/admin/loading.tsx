import { LoadingState } from "@/components/ui/LoadingState";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
      <LoadingState title="管理頁面載入中" compact />
      <div aria-hidden="true" className="space-y-5">
        <div className="space-y-2">
          <Skeleton width={200} height={28} />
          <Skeleton width={320} height={14} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="card space-y-3 p-4">
              <Skeleton width="42%" height={18} />
              <Skeleton height={12} />
              <Skeleton width="72%" height={12} />
              <Skeleton width={96} height={36} rounded={10} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
