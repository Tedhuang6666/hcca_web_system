import { today } from "@/lib/dateUtils";
import type { OrgRead } from "@/lib/api";
import type { OrgMemberOut, OrgMemberTermOut, PositionSummary } from "@/lib/types";

type OrgMember = Omit<OrgMemberOut, "effective_permissions"> & {
  effective_permissions: string[];
  terms: OrgMemberTermOut[];
};

type OrgPanelOverviewProps = {
  org: Pick<OrgRead, "id">;
  positions: PositionSummary[];
  members: OrgMember[];
  metrics: {
    orphanPositions: PositionSummary[];
    riskyUsers: OrgMember[];
  };
};

export function termStatus(
  term: Pick<OrgMemberTermOut, "start_date" | "end_date">
): "待開始" | "已結束" | "現任" {
  const currentDate = today();
  if (term.start_date > currentDate) return "待開始";
  if (term.end_date && term.end_date < currentDate) return "已結束";
  return "現任";
}

export function OrgPanelOverview({
  org,
  positions,
  members,
  metrics,
}: OrgPanelOverviewProps) {
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Metric label="職位" value={positions.length} />
        <Metric label="成員" value={members.length} />
        <Metric label="空職位" value={metrics.orphanPositions.filter((p) => p.org_id === org.id).length} />
        <Metric
          label="高風險人員"
          value={metrics.riskyUsers.filter((u) => members.some((m) => m.id === u.id)).length}
          tone="warning"
        />
      </div>
      <section className="rounded-xl overflow-hidden border! border-border!">
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-elevated! border-b! border-b-border!">
          <h3 className="text-sm font-semibold text-fg-primary!">組織成員與任期</h3>
          <span className="text-xs text-fg-muted!">{members.length} 位成員</span>
        </div>
        {members.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fg-muted!">此組織尚無指派成員任期</p>
        ) : (
          <div>
            {members.map((member, index) => {
              const terms = member.terms.filter((term) => term.org_id === org.id);
              return (
                <div key={member.id} className={`grid grid-cols-1 gap-2 px-4 py-3 sm:grid-cols-[minmax(150px,0.8fr)_minmax(0,1.2fr)] sm:gap-4 ${index < members.length - 1 ? "border-b! border-b-border!" : ""}`}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg-primary!">{member.display_name}</p>
                    <p className="truncate text-xs text-fg-muted!">{member.email}</p>
                  </div>
                  <div className="space-y-1">
                    {terms.map((term) => {
                      const status = termStatus(term);
                      const statusClass = status === "現任" ? "bg-accent-soft! text-accent-text!" : status === "待開始" ? "bg-warning-soft! text-warning!" : "bg-elevated! text-fg-muted!";
                      return (
                        <div key={term.user_position_id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5">
                          <span className="text-xs font-medium text-fg-secondary!">{term.position_name}</span>
                          <span className="flex items-center gap-2 text-xs">
                            <span className="tabular-nums text-fg-muted!">{term.start_date} – {term.end_date ?? "至今"}</span>
                            <span className={`rounded-full px-1.5 py-0.5 ${statusClass}`}>{status}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}

function Metric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "warning";
}) {
  return (
    <div className="rounded-lg p-3 border! border-border! bg-elevated!">
      <div className="text-xs text-fg-muted!">{label}</div>
      <div className={`mt-1 text-xl font-semibold ${tone === "warning" ? "text-warning!" : "text-fg-primary!"}`}>{value}</div>
    </div>
  );
}
