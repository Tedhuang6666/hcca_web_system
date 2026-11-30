import { UsersRound } from "lucide-react";

import type { AgencyPublicMemberOut } from "@/lib/types";
import { isLeadershipTitle } from "./officerRosterUtils";

function OfficerCard({ officer, index = 0 }: { officer: AgencyPublicMemberOut; index?: number }) {
  return (
    <article
      className="min-w-0 border-b py-3 last:border-0"
      data-reveal
      style={{
        "--reveal-delay": `${Math.min(index, 8) * 55}ms`,
        borderColor: "var(--border)",
      } as React.CSSProperties}
    >
      <h4 className="truncate text-sm font-semibold text-[var(--text-primary)]">
        {officer.display_name}
      </h4>
    </article>
  );
}

type OfficerRoleGroup = {
  positionName: string;
  officers: AgencyPublicMemberOut[];
};

function groupOfficersByOrganization(officers: AgencyPublicMemberOut[]) {
  const groups = new Map<string, OfficerRoleGroup[]>();
  for (const officer of officers) {
    const orgName = officer.org_name || "未分組";
    const positionName = officer.title || "未命名職位";
    const roles = groups.get(orgName) ?? [];
    const role = roles.find((item) => item.positionName === positionName);
    if (role) {
      role.officers.push(officer);
    } else {
      roles.push({ positionName, officers: [officer] });
    }
    groups.set(orgName, roles);
  }
  return Array.from(groups, ([orgName, roles]) => ({
    orgName,
    roles: roles.sort(
      (a, b) => Number(isLeadershipTitle(b.positionName)) - Number(isLeadershipTitle(a.positionName)),
    ),
  }));
}

export default function PublicOfficerDirectory({ officers }: { officers: AgencyPublicMemberOut[] }) {
  const grouped = groupOfficersByOrganization(officers);

  return (
    <div className="space-y-10">
      {grouped.map(({ orgName, roles }) => (
        <section key={orgName} aria-labelledby={grouped.length > 1 ? `org-${orgName}` : undefined}>
          {/* 機關頁只有單一組織時，標題已由機關頁提供 */}
          {grouped.length > 1 && (
            <h3 id={`org-${orgName}`} className="mb-5 text-xl font-bold">{orgName}</h3>
          )}
          <div
            className="overflow-hidden rounded-2xl border"
            style={{ background: "var(--bg-surface)", borderColor: "var(--border)" }}
          >
            {roles.map((role) => {
              const isLeader = isLeadershipTitle(role.positionName);
              return (
                <div
                  key={role.positionName}
                  className="grid gap-4 border-b px-5 py-5 last:border-0 sm:grid-cols-[10rem,1fr] sm:items-start"
                  style={{
                    borderColor: "var(--border)",
                    background: isLeader ? "var(--primary-dim)" : undefined,
                  }}
                >
                  <h3 className="text-sm font-bold">{role.positionName}</h3>
                  <div className="grid gap-x-5 sm:grid-cols-2">
                    {role.officers.map((officer, index) => (
                      <OfficerCard
                        key={`${officer.display_name}-${index}`}
                        officer={officer}
                        index={index}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {grouped.length === 0 && (
        <div
          className="rounded-xl border p-10 text-center"
          style={{ background: "var(--bg-surface)", borderColor: "var(--border)" }}
        >
          <UsersRound className="mx-auto" size={24} style={{ color: "var(--primary-text)" }} aria-hidden />
          <p className="mt-3 text-sm font-semibold">目前尚未設定公開幹部</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">公開名冊更新後會在這裡顯示。</p>
        </div>
      )}
    </div>
  );
}
