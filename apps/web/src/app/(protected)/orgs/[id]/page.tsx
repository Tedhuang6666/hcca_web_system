"use client";
import { useEffect, useState, useMemo } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { authFetch, orgsApi, adminApi, withFallback, apiErrorMessage } from "@/lib/api";
import { apiUrl } from "@/lib/config";
import type { OrgRead } from "@/lib/api";
import type { OrgWithPositions, AdminUserDetail } from "@/lib/types";
import { LoadingState } from "@/components/ui/LoadingState";

interface PositionBasic {
  id: string;
  name: string;
  permission_codes: string[];
}

export default function OrgDetailPage() {
  const { id } = useParams<{ id: string }>();

  const [org, setOrg] = useState<OrgRead | null>(null);
  const [allOrgs, setAllOrgs] = useState<OrgRead[]>([]);
  const [positions, setPositions] = useState<PositionBasic[]>([]);
  const [users, setUsers] = useState<AdminUserDetail[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const superuser = typeof window !== "undefined" && sessionStorage.getItem("is_superuser") === "true";
    setIsAdmin(superuser);

    Promise.all([
      orgsApi.get(id),
      withFallback(orgsApi.list(), []),
    ]).then(([o, all]) => {
      setOrg(o);
      setAllOrgs(all);
    }).catch(e => toast.error(apiErrorMessage(e, "載入組織資訊失敗")))
      .finally(() => setLoading(false));

    // 嘗試載入職位（帶 permission codes）
    adminApi.listOrgsWithPositions()
      .then((orgsWithPos: OrgWithPositions[]) => {
        const found = orgsWithPos.find(o => o.id === id);
        if (found) setPositions(found.positions);
      })
      .catch(() => {
        // 非管理員：fallback 到 GET /orgs/{id}/positions（無 permission_codes）
        authFetch(apiUrl(`/orgs/${id}/positions`))
          .then(r => r.json())
          .then((ps: { id: string; name: string }[]) =>
            setPositions(ps.map(p => ({ id: p.id, name: p.name, permission_codes: [] })))
          )
          .catch(() => {});
      });

    // 嘗試載入成員（需 admin）
    adminApi.listUsers()
      .then(setUsers)
      .catch(() => setUsers([]));

  }, [id]);

  const parent = useMemo(() => allOrgs.find(o => o.id === org?.parent_id), [allOrgs, org]);
  const children = useMemo(() => allOrgs.filter(o => o.parent_id === id), [allOrgs, id]);

  // 各職位的成員
  const membersByPos = useMemo(() => {
    const m: Record<string, AdminUserDetail[]> = {};
    positions.forEach(p => {
      m[p.id] = users.filter(u => u.positions.some(up => up.id === p.id));
    });
    return m;
  }, [positions, users]);

  // 整個組織的所有成員（去重）
  const orgMembers = useMemo(() => {
    const seen = new Set<string>();
    const result: AdminUserDetail[] = [];
    positions.forEach(p => {
      (membersByPos[p.id] ?? []).forEach(u => {
        if (!seen.has(u.id)) { seen.add(u.id); result.push(u); }
      });
    });
    return result;
  }, [positions, membersByPos]);

  if (loading || !org) {
    return (
      <div className="flex justify-center py-32">
        <LoadingState title="組織載入中" compact />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl space-y-5">
      {/* 頁首 */}
      <div className="flex flex-wrap items-start gap-3">
        <Link href="/orgs" className="topbar-icon-btn mt-0.5" aria-label="返回組織列表">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            {parent && (
              <>
                <Link href={`/orgs/${parent.id}`} className="break-words text-sm text-fg-muted! hover:underline"
                  >
                  {parent.name}
                </Link>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2.5"  className="text-fg-disabled!">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </>
            )}
            <h1 className="min-w-0 break-words text-xl font-semibold text-fg-primary!">{org.name}</h1>
          </div>
          {org.description && (
            <p className="mt-0.5 break-words text-sm text-fg-muted!">{org.description}</p>
          )}
          <p className="mt-1 text-xs text-fg-disabled!">
            {positions.length} 個職位 · {orgMembers.length} 位成員
          </p>
        </div>
        {isAdmin && (
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <Link href="/admin/people?section=organization"
              className="inline-flex min-h-11 w-full flex-shrink-0 items-center justify-center rounded-lg border! border-border-strong! px-3 py-2 text-xs text-accent-text! transition-colors sm:w-auto"
              >
              管理權限
            </Link>
          </div>
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
        {/* 左欄：職位 + 成員 */}
        <div className="lg:col-span-2 space-y-4">

          {/* 職位列表 */}
          <div className="overflow-hidden rounded-2xl border! border-border!">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b! border-b-border! bg-elevated! px-4 py-3"
              >
              <h2 className="text-sm font-semibold text-fg-primary!">
                職位列表
                <span className="ml-2 text-xs font-normal text-fg-muted!">
                  ({positions.length})
                </span>
              </h2>
            </div>
            {positions.length === 0 ? (
              <div className="py-10 text-center text-sm text-fg-muted!" >
                此組織尚無職位
              </div>
            ) : (
              <ul>
                {positions.map((pos) => {
                  const members = membersByPos[pos.id] ?? [];
                  return (
                    <li key={pos.id}
                      className="space-y-2 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-accent!"
                          />
                        <span className="min-w-0 break-words text-sm font-medium text-fg-primary!">
                          {pos.name}
                        </span>
                        <span className="ml-auto shrink-0 rounded bg-elevated! px-1.5 py-0.5 text-xs text-fg-muted!"
                          >
                          {members.length} 人
                        </span>
                      </div>
                      {/* 權限碼 */}
                      {pos.permission_codes.length > 0 && (
                        <div className="flex flex-wrap gap-1 ml-3.5">
                          {pos.permission_codes.map(code => (
                            <span key={code}
                              className="break-all rounded border border-[var(--primary-dim)] bg-accent-soft! px-1.5 py-0.5 font-mono text-xs text-accent-text!">
                              {code}
                            </span>
                          ))}
                        </div>
                      )}
                      {/* 成員 */}
                      {members.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 ml-3.5">
                          {members.map(u => (
                            <span key={u.id}
                              className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg bg-elevated! border! border-border! text-fg-secondary!"
                              >
                              <span className="w-4 h-4 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 bg-accent-soft! text-accent-text!"
                                >
                                {u.display_name.charAt(0)}
                              </span>
                              {u.display_name}
                              {u.student_id && (
                                <span  className="text-fg-disabled!">#{u.student_id}</span>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* 所有成員（去重） */}
          {orgMembers.length > 0 && (
            <div className="overflow-hidden rounded-2xl border! border-border!">
              <div className="border-b! border-b-border! bg-elevated! px-4 py-3">
                <h2 className="text-sm font-semibold text-fg-primary!">
                  成員名單
                  <span className="ml-2 text-xs font-normal text-fg-muted!">
                    ({orgMembers.length} 人)
                  </span>
                </h2>
              </div>
              <ul>
                {orgMembers.map((u) => {
                  const myPositions = u.positions.filter(p => positions.some(pos => pos.id === p.id));
                  return (
                    <li key={u.id}
                      className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-4 py-3 last:border-b-0 sm:flex-nowrap">
                      <div className="w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold bg-accent-soft! text-accent-text!"
                        >
                        {u.display_name.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-words text-sm font-medium text-fg-primary!">
                            {u.display_name}
                          </span>
                          {!u.is_active && (
                            <span className="rounded bg-[var(--danger-dim)] px-1 py-0.5 text-xs text-[var(--danger)]">停用</span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1 mt-0.5">
                          {myPositions.map(p => (
                            <span key={p.id} className="text-xs text-fg-muted!" >
                              {p.name}
                            </span>
                          ))}
                        </div>
                      </div>
                      {u.student_id && (
                        <span className="text-xs flex-shrink-0 text-fg-muted!" >
                          #{u.student_id}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* 右欄：組織資訊 */}
        <div className="space-y-4">
          {/* 上下層組織 */}
          <div className="space-y-3 rounded-2xl border! border-border! p-4">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-fg-muted!"
              >組織架構</h2>

            {parent ? (
              <div>
                <p className="text-xs mb-1 text-fg-disabled!" >上層組織</p>
                <Link href={`/orgs/${parent.id}`}
                  className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border! border-border! px-3 py-2 no-underline! transition-colors hover:bg-[var(--bg-elevated)]"
                  >
                  <div className="w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold flex-shrink-0 bg-accent-soft! text-accent-text!"
                    >
                    {parent.name.charAt(0)}
                  </div>
                  <span className="min-w-0 break-words text-xs font-medium text-fg-secondary!">{parent.name}</span>
                </Link>
              </div>
            ) : (
              <p className="text-xs text-fg-disabled!" >頂層組織</p>
            )}

            {children.length > 0 && (
              <div>
                <p className="text-xs mb-1.5 text-fg-disabled!" >
                  下層組織（{children.length}）
                </p>
                <div className="space-y-1">
                  {children.map(c => (
                    <Link key={c.id} href={`/orgs/${c.id}`}
                      className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border! border-border! px-3 py-2 no-underline! transition-colors hover:bg-[var(--bg-elevated)]"
                      >
                      <div className="w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold flex-shrink-0 bg-elevated! text-fg-muted!"
                        >
                        {c.name.charAt(0)}
                      </div>
                      <span className="min-w-0 break-words text-xs text-fg-secondary!">{c.name}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 統計 */}
          <div className="space-y-3 rounded-2xl border! border-border! p-4">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-fg-muted!"
              >統計</h2>
            {[
              { label: "職位數", value: positions.length },
              { label: "成員人數", value: orgMembers.length },
              { label: "下層組織", value: children.length },
            ].map(({ label, value }) => (
              <div key={label} className="flex items-center justify-between">
                <span className="text-xs text-fg-muted!" >{label}</span>
                <span className="text-sm font-semibold text-fg-primary!" >{value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
