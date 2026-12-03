"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "@/components/ui/IntentLink";
import Image from "next/image";
import { ArrowLeft, Search, WifiOff } from "lucide-react";
import ThemeToggle from "@/components/ui/ThemeToggle";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { authFetch } from "@/lib/api/core";
import type { NotificationItem } from "@/lib/api/notifications";
import { notificationsApi } from "@/lib/api/notifications";
import type { TaskItem } from "@/lib/api/tasks";
import { tasksApi } from "@/lib/api/tasks";
import { apiUrl } from "@/lib/config";
import { useWS } from "@/hooks/useWS";
import { useLowDataMode } from "@/hooks/useLowDataMode";
import { useInboxCountsContext } from "@/contexts/InboxCountsContext";
import { usePermissions } from "@/hooks/usePermissions";
import { clearAuthCache } from "@/lib/auth-cache";
import {
  APP_HOME_CRUMB,
  PUBLIC_HOME_CRUMB,
  getBreadcrumbs,
  getCompactCrumbs,
  getPageTitle,
} from "@/lib/breadcrumb";
import type { Crumb } from "@/lib/breadcrumb";
import { OPEN_COMMAND_MENU_EVENT } from "./CommandMenu";

interface TopbarProps {
  onMenuClick?: () => void;
  /** 側邊選單目前是否展開，供 aria-expanded 使用。 */
  menuExpanded?: boolean;
}

function MobileBreadcrumb({ items, fallbackTitle }: { items: Crumb[]; fallbackTitle: string }) {
  const current = items[items.length - 1]?.label ?? fallbackTitle;
  // 起點（平台首頁／首頁）不重複顯示在手機標題前。
  const candidate = items.length > 2 ? items[items.length - 2] : undefined;
  const parent = candidate && candidate.label !== "…" ? candidate : undefined;
  const showParent = parent !== undefined;

  return (
    <nav
      aria-label="目前位置"
      className="topbar-mobile-title-content min-w-0 overflow-hidden">
      {showParent && (
        <span className="topbar-mobile-parent max-w-[40%] truncate">
          {parent?.label}
        </span>
      )}
      {showParent && (
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="topbar-mobile-separator flex-shrink-0"
          aria-hidden="true">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      )}
      <span
        aria-current="page"
        className="min-w-0 truncate whitespace-nowrap text-[15px] font-semibold leading-tight text-fg-primary!"
        >
        {current}
      </span>
    </nav>
  );
}

export default function Topbar({ onMenuClick, menuExpanded }: TopbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [userName, setUserName] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [userAvatar, setUserAvatar] = useState<string | null>(null);
  const [isSuperuser, setIsSuperuser] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showBell, setShowBell] = useState(false);
  const [previewNtfs, setPreviewNtfs] = useState<NotificationItem[]>([]);
  const [previewTasks, setPreviewTasks] = useState<TaskItem[]>([]);
  const [userRoom, setUserRoom] = useState<string | null>(null);
  const lowDataMode = useLowDataMode();
  const { taskCount, unreadCount, setTaskCount, setUnreadCount, refresh: refreshCounts } =
    useInboxCountsContext();
  const { isAdmin, permissions } = usePermissions();
  const hasTaskAccess = isAdmin
    || permissions.has("admin:all")
    || Array.from(permissions).some(
      (permission) => permission.startsWith("document:") || permission.startsWith("regulation:"),
    );
  const visibleTaskCount = hasTaskAccess ? taskCount : 0;
  const menuRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);
  const bellTriggerRef = useRef<HTMLButtonElement>(null);
  const bellDialogRef = useRef<HTMLDivElement>(null);

  const crumbRoot = isLoggedIn ? APP_HOME_CRUMB : PUBLIC_HOME_CRUMB;
  const crumbs = useMemo(() => getBreadcrumbs(pathname, crumbRoot), [crumbRoot, pathname]);
  const compactCrumbs = useMemo(() => getCompactCrumbs(crumbs), [crumbs]);
  const pageTitle = useMemo(() => getPageTitle(pathname, crumbRoot), [crumbRoot, pathname]);
  const parentHref = crumbs.length >= 2 ? crumbs[crumbs.length - 2]?.href : undefined;
  const showBack = crumbs.length > 2;  // 至少有 首頁 / X / Y 時才顯示

  useEffect(() => {
    const userId = localStorage.getItem("user_id");
    setIsLoggedIn(!!userId);
    setUserRoom(userId ? `user:${userId}` : null);
    setUserName(localStorage.getItem("user_name") ?? "");
    setUserEmail(localStorage.getItem("user_email") ?? "");
    setUserAvatar(localStorage.getItem("user_avatar"));
    setIsSuperuser(sessionStorage.getItem("is_superuser") === "true");
  }, []);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setShowBell(false);
      }
    }
    if (showMenu || showBell) document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [showMenu, showBell]);

  useEffect(() => {
    if (!showBell) return;
    const dialog = bellDialogRef.current;
    const firstFocusable = dialog?.querySelector<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    (firstFocusable ?? dialog)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setShowBell(false);
      bellTriggerRef.current?.focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showBell]);

  useWS(
    userRoom,
    useCallback((msg) => {
      if (msg.type === "inbox.changed") {
        refreshCounts();
        return;
      }
      if (msg.type !== "notification.created") return;
      const unread = typeof msg.unread === "number" ? msg.unread : null;
      if (unread !== null) setUnreadCount(unread);
      refreshCounts();
      if (msg.notification && typeof msg.notification === "object") {
        setPreviewNtfs((items) => [msg.notification as NotificationItem, ...items].slice(0, 5));
      }
    }, [refreshCounts, setUnreadCount]),
    Boolean(userRoom) && !lowDataMode,
  );

  const openBell = async () => {
    setShowBell(v => !v);
    if (!showBell) {
      try {
        const [items, inbox] = await Promise.all([
          notificationsApi.list(false, 5),
          hasTaskAccess
            ? tasksApi.list().catch(() => ({ items: [] as TaskItem[], total: 0, by_module: {} }))
            : Promise.resolve({ items: [] as TaskItem[], total: 0, by_module: {} }),
        ]);
        setPreviewNtfs(items);
        setPreviewTasks(inbox.items.slice(0, 5));
        setTaskCount(inbox.total);
      } catch {
        setPreviewNtfs([]);
        setPreviewTasks([]);
      }
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setUnreadCount(0);
      setPreviewNtfs((items) => items.map((item) => ({ ...item, is_read: true })));
    } catch { /* ignore */ }
  };

  const handleBack = () => {
    // 優先用 router.back()，使用者可獲得正確 scroll restoration；
    // 但若 history 不足（直連深層頁），fallback 到上一層 href。
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else if (parentHref) {
      router.push(parentHref);
    } else {
      router.push("/");
    }
  };

  const handleLogout = async () => {
    try {
      await authFetch(apiUrl("/auth/logout"), {
        method: "POST",
        credentials: "include",
      });
    } catch { /* ignore */ }
    clearAuthCache();
    router.replace("/login");
  };

  const initials = userName ? userName.charAt(0).toUpperCase() : "U";

  return (
    <header
      className="topbar-header sticky top-0 z-[100] flex h-14 flex-shrink-0 items-center justify-between gap-2 border-b border-[var(--topbar-border)] bg-[var(--topbar-bg)] px-4 shadow-[var(--shadow-xs)] backdrop-blur-[12px] backdrop-saturate-[1.6] md:px-5"
      role="banner">

      {/* 左側：選單 + 返回 + 麵包屑/標題 */}
      <div className="topbar-leading flex items-center gap-2 min-w-0 flex-1">
        <button
          onClick={onMenuClick}
          className="topbar-icon-btn"
          aria-label="切換側邊選單"
          aria-expanded={menuExpanded}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <line x1="3" y1="6"  x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>

        {showBack && (
          <button
            type="button"
            onClick={handleBack}
            className="topbar-icon-btn"
            aria-label="返回上一頁">
            <ArrowLeft size={15} aria-hidden={true} />
          </button>
        )}

        {/* 桌面：完整麵包屑 */}
        <div className="hidden lg:block min-w-0 flex-1">
          <Breadcrumb items={crumbs} />
        </div>

        {/* 行動裝置：上層小字、當前頁突出顯示 */}
        <div className="topbar-mobile-title lg:hidden min-w-0 flex-1">
          <MobileBreadcrumb items={compactCrumbs} fallbackTitle={pageTitle} />
        </div>
      </div>

      {/* 右側：搜尋 + 通知 + 主題 + 使用者 */}
      <div className="topbar-actions flex items-center gap-1.5">
        {isLoggedIn && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_MENU_EVENT))}
            className="topbar-icon-btn topbar-search-action"
            aria-label="搜尋或執行操作"
            title="搜尋或執行操作（Ctrl K）"
          >
            <Search size={15} aria-hidden={true} />
          </button>
        )}
        {isLoggedIn && (
        <div className="relative" ref={bellRef}>
          <button
            ref={bellTriggerRef}
            type="button"
            onClick={openBell}
            className="topbar-icon-btn topbar-notification-trigger relative"
            aria-label={`通知與待辦${(unreadCount + visibleTaskCount) > 0 ? `（${unreadCount} 則未讀通知、${visibleTaskCount} 件待辦）` : ""}`}
            aria-expanded={showBell}
            aria-haspopup="dialog"
            aria-controls="topbar-notification-preview">
            <svg className="topbar-bell-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {(unreadCount + visibleTaskCount) > 0 && (
              <span
                key={unreadCount + visibleTaskCount}
                className="notification-badge absolute -top-1 -right-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[var(--danger)] px-1 text-xs font-bold text-white"
                aria-hidden="true">
                {(unreadCount + visibleTaskCount) > 99 ? "99+" : (unreadCount + visibleTaskCount)}
              </span>
            )}
          </button>

          {showBell && (
            <div
              ref={bellDialogRef}
              id="topbar-notification-preview"
              role="dialog"
              aria-label="通知預覽"
              tabIndex={-1}
              className="motion-popover absolute right-0 top-full z-50 mt-1.5 w-72 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border! border-border-strong! bg-elevated! shadow-[var(--shadow-xl)]">
              {hasTaskAccess && <>
              {/* 待辦區 */}
              <div className="px-4 py-2.5 flex items-center justify-between border-b! border-b-border! bg-hover!"
                >
                <p className="text-xs font-semibold text-fg-primary!" >
                  待辦中心
                </p>
                {visibleTaskCount > 0 && (
                  <span className="rounded-full bg-[var(--warning)] px-1.5 py-0.5 text-xs font-medium text-white">
                    {visibleTaskCount > 99 ? "99+" : visibleTaskCount}
                  </span>
                )}
              </div>
              <div className="max-h-44 overflow-y-auto">
                {previewTasks.length === 0 ? (
                  <p className="text-xs text-center py-4 text-fg-muted!" >
                    目前沒有待辦
                  </p>
                ) : (
                  previewTasks.map((t, idx) => (
                    <div key={t.id} className={idx < previewTasks.length - 1 ? "border-b border-[var(--border)]" : ""}>
                      <Link
                        href={t.href}
                        onClick={() => setShowBell(false)}
                        className="motion-notification-row flex items-start gap-2 px-4 py-2.5 transition-colors no-underline! hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                        <span className={`mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full ${t.severity === "critical" ? "bg-[var(--danger)]" : t.severity === "warning" ? "bg-[var(--warning)]" : "bg-[var(--primary)]"}`}
                          aria-hidden="true" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium truncate text-fg-primary!"
                            >
                            {t.title}
                          </p>
                          {t.subtitle && (
                            <p className="text-xs truncate mt-0.5 text-fg-muted!"
                              >
                              {t.subtitle}
                            </p>
                          )}
                        </div>
                      </Link>
                    </div>
                  ))
                )}
              </div>
              <Link href="/tasks" onClick={() => setShowBell(false)}
                className="block px-4 py-2 text-center text-xs font-medium text-accent-text! no-underline! border-b! border-b-border!"
                >
                查看全部待辦 →
              </Link>
              </>}

              {/* 通知區 */}
              <div className="px-4 py-2.5 flex items-center justify-between border-b! border-b-border! bg-hover!"
                >
                <p className="text-xs font-semibold text-fg-primary!" >
                  最新通知
                </p>
                <div className="flex items-center gap-2">
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-[var(--danger)] px-1.5 py-0.5 text-xs font-medium text-white">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    disabled={unreadCount === 0}
                    className="text-xs font-medium disabled:opacity-40 text-accent-text!"
                    >
                    全數已讀
                  </button>
                </div>
              </div>
              <div className="max-h-44 overflow-y-auto">
                {previewNtfs.length === 0 ? (
                  <p className="text-xs text-center py-4 text-fg-muted!" >
                    目前沒有通知
                  </p>
                ) : (
                  previewNtfs.map((n, idx) => (
                    <div key={n.id} className={idx < previewNtfs.length - 1 ? "border-b border-[var(--border)]" : ""}>
                      <Link
                        href={n.link ?? "/"}
                        onClick={() => setShowBell(false)}
                        className="motion-notification-row flex items-start gap-2 px-4 py-2.5 transition-colors no-underline! hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                        {!n.is_read && (
                          <span className="notification-unread-dot w-1.5 h-1.5 rounded-full flex-shrink-0 mt-1.5 bg-accent!"
                             aria-hidden="true" />
                        )}
                        <div className={`flex-1 min-w-0 ${n.is_read ? "pl-3" : ""}`}>
                          <p className="text-xs font-medium truncate text-fg-primary!"
                            >
                            {n.title}
                          </p>
                          <p className="text-xs mt-0.5 text-fg-disabled!"
                            >
                            {new Date(n.created_at).toLocaleDateString("zh-TW")}
                          </p>
                        </div>
                      </Link>
                    </div>
                  ))
                )}
              </div>
              <div className="px-4 py-2 border-t! border-t-border!" >
                <Link href="/notifications" onClick={() => setShowBell(false)}
                  className="block text-center text-xs font-medium text-accent-text! no-underline!"
                  >
                  查看全部通知 →
                </Link>
              </div>
            </div>
          )}
        </div>
        )}

        <div className="topbar-theme-action">
          <ThemeToggle />
        </div>

        <div className="topbar-divider w-px h-4 mx-1 bg-border!"  aria-hidden="true" />

        {isLoggedIn ? (
          <div className="topbar-user-menu relative" ref={menuRef}>
            <button
              onClick={() => setShowMenu((p) => !p)}
              className={`flex h-9 cursor-pointer items-center gap-2 rounded-lg border! border-border! px-2 transition-colors ${showMenu ? "bg-[var(--bg-hover)]" : "bg-transparent"}`}
              aria-label="使用者選單"
              aria-expanded={showMenu}
              aria-haspopup="menu">

              {userAvatar ? (
                <Image
                  src={userAvatar}
                  alt={userName}
                  width={24}
                  height={24}
                  unoptimized
                  className="h-6 w-6 rounded-full border-[1.5px] border-[var(--primary)] object-cover opacity-[0.92]"
                />
              ) : (
                <div
                  className="topbar-user-initials flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold text-accent-text!"
                  aria-hidden="true">
                  {initials}
                </div>
              )}

              <span className="text-xs font-medium max-w-24 truncate hidden sm:block text-fg-secondary!"
                >
                {userName || "使用者"}
              </span>

              {isSuperuser && (
                <span
                  className="hidden sm:block text-xs px-1.5 py-0.5 rounded-sm font-medium leading-none bg-warning-soft! text-warning! border! border-warning-border!"
                  >
                  管理員
                </span>
              )}

              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true" className={`text-fg-muted! transition-transform duration-150 ${showMenu ? "rotate-180" : "rotate-0"}`}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {showMenu && (
              <div
                role="menu"
                className="motion-popover absolute right-0 top-full z-50 mt-1.5 w-52 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border! border-border-strong! bg-elevated! shadow-[var(--shadow-xl)]">
                <div className="px-4 py-3 border-b! border-b-border!" >
                  <p className="text-sm font-semibold truncate text-fg-primary!" >
                    {userName || "—"}
                  </p>
                  <p className="text-xs truncate mt-0.5 text-fg-muted!" >
                    {userEmail}
                  </p>
                </div>

                <div className="py-1" role="none">
                  <Link
                    href="/settings/account"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm text-fg-secondary! no-underline! transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                    帳號與個人資料
                  </Link>
                  <Link
                    href="/settings/notifications"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm text-fg-secondary! no-underline! transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    </svg>
                    通知偏好
                  </Link>
                  <Link
                    href="/settings/data-saver"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm text-fg-secondary! no-underline! transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                    <WifiOff size={14} aria-hidden={true} />
                    省流模式
                  </Link>
                  <Link
                    href="/settings/security"
                    role="menuitem"
                    onClick={() => setShowMenu(false)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left text-sm text-fg-secondary! no-underline! transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    安全設定
                  </Link>

                  <div className="my-1 border-t! border-t-border!" />

                  <button
                    role="menuitem"
                    onClick={handleLogout}
                    className="flex w-full cursor-pointer items-center gap-2.5 border-0! bg-transparent px-4 py-2.5 text-left text-sm text-danger! transition-colors hover:bg-[var(--danger-dim)] focus-visible:bg-[var(--danger-dim)]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    登出
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <Link
            href="/login"
            className="topbar-login-action flex h-9 items-center gap-1.5 rounded-lg border! border-border-strong! bg-accent-soft! px-3 text-xs font-medium text-accent-text! no-underline! transition-colors hover:opacity-85"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              <polyline points="10 17 15 12 10 7" />
              <line x1="15" y1="12" x2="3" y2="12" />
            </svg>
            登入
          </Link>
        )}
      </div>
    </header>
  );
}
