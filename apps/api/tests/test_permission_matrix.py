"""權限矩陣自動測試

遍歷所有 FastAPI 路由，斷言每條路由的保護等級符合預期。
任何新增到「完全公開」分類但未登記在 KNOWN_PUBLIC_ROUTES 的路由都會讓測試失敗，
迫使開發者明確審查並宣告其為公開端點。

保護等級（由強到弱）：
  PERMISSION   — 掛有 require_permission / require_any / require_org_permission
  LOGIN        — 需登入（has get_current_active_user）但無明確權限碼
  PUBLIC       — 完全無需認證

此測試的目的是「防遺漏」，不是「驗正確性」。
"""

from __future__ import annotations

from collections.abc import Sequence

import pytest
from fastapi.routing import APIRoute, RouteContext, iter_route_contexts
from starlette.routing import BaseRoute

from api.dependencies.api_key_auth import ApiScopeChecker, api_key_required
from api.dependencies.auth import get_current_active_user
from api.dependencies.permissions import (
    AnyPermissionChecker,
    OrgScopedPermissionChecker,
    PermissionChecker,
)
from api.main import app
from api.routers.agent_observability import require_performance_token

# ---------------------------------------------------------------------------
# 已知且刻意公開的路由（無需任何認證）
# 維護說明：若需新增公開端點，在此加入 (path, method) 並說明理由。
# ---------------------------------------------------------------------------
KNOWN_PUBLIC_ROUTES: set[tuple[str, str]] = {
    # 根路徑 / 健康探測
    ("/", "GET"),
    ("/health", "GET"),
    ("/health/ready", "GET"),
    ("/health/live", "GET"),
    ("/ready", "GET"),
    ("/metrics", "GET"),
    # 部署探針使用專用 X-Observability-Agent-Token；非使用者認證端點。
    ("/internal/observability/snapshot", "GET"),
    ("/live", "GET"),
    # 匿名前端 runtime error 回報；不依賴登入，才能捕捉登入/公開頁面崩潰。
    ("/system/client-errors", "POST"),
    # 匿名 Web Vitals 回報使用 sendBeacon，無法附加登入 session 或 CSRF header。
    ("/analytics/client-metrics", "POST"),
    ("/analytics/client-metrics/batch", "POST"),
    # 匿名 React Profiler 回報同樣需支援未登入頁面，且只接受受限數值 schema。
    ("/analytics/component-metrics", "POST"),
    ("/analytics/component-metrics/batch", "POST"),
    # 模組健康探測（每個 router 一條 __module_health__ 端點）
    ("/announcements/__module_health__", "GET"),
    ("/documents/__module_health__", "GET"),
    ("/council-proposals/__module_health__", "GET"),
    ("/discord/__module_health__", "GET"),
    ("/elections/__module_health__", "GET"),
    ("/exam-papers/__module_health__", "GET"),
    ("/judicial-petitions/__module_health__", "GET"),
    ("/line/__module_health__", "GET"),
    ("/merchandise-submissions/__module_health__", "GET"),
    ("/partner-map/__module_health__", "GET"),
    ("/partner-map/discover", "GET"),
    ("/partner-map/directory", "GET"),
    ("/recommended-vendors", "GET"),
    ("/recommended-vendors/categories", "GET"),
    ("/recommended-vendors/menus/{menu_id}/file", "GET"),
    ("/recommended-vendors/{vendor_id}", "GET"),
    ("/recommended-vendors/__module_health__", "GET"),
    ("/email/__module_health__", "GET"),
    ("/finance/__module_health__", "GET"),
    ("/publications/__module_health__", "GET"),
    ("/tasks/__module_health__", "GET"),
    ("/petitions/__module_health__", "GET"),
    ("/regulations/__module_health__", "GET"),
    ("/shop/__module_health__", "GET"),
    ("/surveys/__module_health__", "GET"),
    # 認證流程
    ("/auth/google/login", "GET"),
    ("/auth/google/callback", "GET"),
    ("/auth/google/one-tap", "POST"),
    ("/auth/discord/login", "GET"),
    ("/auth/discord/callback", "GET"),
    ("/auth/logout", "POST"),
    ("/auth/refresh", "POST"),
    ("/auth/mfa/exchange-challenge", "GET"),
    ("/auth/mfa/login/verify", "POST"),
    # Passkey 登入流程允許訪客開始驗證，完成後才建立登入 session
    ("/auth/mfa/passkeys/authentication/options", "POST"),
    ("/auth/mfa/passkeys/authentication/verify", "POST"),
    # Discord / LINE webhook（由外部服務呼叫，帶有 HMAC 簽章）
    ("/discord/callback", "GET"),
    ("/discord/open", "GET"),
    ("/line/open", "GET"),
    ("/line/webhook", "POST"),
    ("/email/resend/webhook", "POST"),
    # 短網址解析供匿名訪客跳轉至已管理的公開內容。
    ("/short-links/resolve/{slug}", "GET"),
    # 公開資訊（法規、公文、公告等刻意對外公開）
    ("/documents", "GET"),
    ("/documents/{doc_id}", "GET"),
    ("/documents/{doc_id}/attachments", "GET"),
    ("/documents/{doc_id}/attachments/{att_id}/download", "GET"),
    ("/documents/{doc_id}/attachments/{att_id}/preview", "GET"),
    ("/announcements", "GET"),
    ("/announcements/active-urgent", "GET"),
    ("/announcements/{ann_id}", "GET"),
    ("/regulations", "GET"),
    ("/regulations/search", "GET"),
    ("/regulations/{reg_id}", "GET"),
    ("/regulations/{reg_id}/articles", "GET"),
    ("/regulations/{reg_id}/tree", "GET"),
    ("/regulations/{reg_id}/revisions", "GET"),
    ("/regulations/{reg_id}/diff", "POST"),
    ("/regulations/{reg_id}/print", "GET"),
    ("/regulations/{reg_id}/reference-warnings", "GET"),
    ("/regulations/{reg_id}/time-machine", "GET"),
    ("/regulations/{reg_id}/usage-context", "GET"),
    # 已核准且已發布預算的公開檢視，不含未核准或內部財務資料。
    ("/finance/public/budgets", "GET"),
    ("/finance/public/budgets/{budget_id}", "GET"),
    ("/finance/public/budgets/{budget_id}/totals", "GET"),
    ("/finance/public/expenses", "GET"),
    # 憑證僅隨已公開且核准的預算支出公開。
    ("/finance/public/budgets/{budget_id}/expenses/{expense_id}/evidence/{evidence_id}", "GET"),
    # 請款明細與附件僅隨已公開預算中的已核准請款公開。
    ("/finance/public/budgets/{budget_id}/expense-claims/{entry_id}", "GET"),
    (
        "/finance/public/budgets/{budget_id}/expense-claims/{entry_id}/evidence/{evidence_id}",
        "GET",
    ),
    # 陳情（送件與本人查詢都要求登入）
    ("/petitions", "POST"),
    ("/petitions/lookup", "GET"),
    ("/petitions/types", "GET"),
    # 公開陳情查閱；案件操作依登入身分與案件歸屬確認本人
    ("/petitions/public", "GET"),
    ("/petitions/public/{case_id}", "GET"),
    ("/petitions/{case_id}/public-response", "POST"),
    ("/petitions/{case_id}/attachments", "POST"),
    ("/petitions/{case_id}/attachments/{attachment_id}/download", "GET"),
    ("/petitions/{case_id}/supplement", "POST"),
    # 陳情人必須以登入身分修改尚未分案內容
    ("/petitions/{case_id}/content", "PATCH"),
    ("/petitions/share", "POST"),
    # 議案（公開查閱）
    ("/council-proposals", "POST"),
    # 問卷（公開填答）
    ("/surveys/public", "GET"),
    ("/surveys/public/{survey_id}", "GET"),
    ("/surveys/{survey_id}/submit", "POST"),
    # 匿名填答者以 anon_token 讀取與更新自己的回應；登入者同樣受本人限制。
    ("/surveys/{survey_id}/my-responses", "GET"),
    ("/surveys/{survey_id}/responses/{response_id}", "PATCH"),
    # 選舉（公開資訊與即時牆）
    ("/elections/public", "GET"),
    ("/elections/public/{election_ref}/live", "GET"),
    # 校商公開商品目錄與商品詳情
    ("/shop/catalog", "GET"),
    ("/shop/products", "GET"),
    ("/shop/products/{product_id}", "GET"),
    # 公開可用優惠可匿名瀏覽，登入時再按帳號篩選。
    ("/shop/promotions/available", "GET"),
    # 校外合作地圖（公開）
    ("/partner-map", "GET"),
    ("/partner-map/businesses/{business_id}", "GET"),
    ("/partner-map/businesses/{business_id}/flyer", "GET"),
    ("/partner-map/businesses/{business_id}/images/{image_id}", "GET"),
    ("/partner-map/submissions", "POST"),
    ("/partner-map/tags", "GET"),
    # 特約商家申請（公開表單與匿名送出）
    ("/partner-map/applications/portal", "GET"),
    ("/partner-map/applications", "POST"),
    # 校商投稿圖片（URL 具簽名 token 與期限）
    ("/merchandise-submissions/discord-images/{file_id}", "GET"),
    # 政策同意（公開版本瀏覽）
    ("/policies/public/{kind}", "GET"),
    ("/policies/public/{kind}/versions", "GET"),
    ("/policies/public/{kind}/{version}", "GET"),
    # 通知訂閱管理（退訂連結帶 token）
    ("/notifications/unsubscribe", "POST"),
    ("/notifications/web-push/config", "GET"),
    # 公開網站資訊
    # 自治機關專頁：只回傳已發布機關與項目
    ("/agencies", "GET"),
    ("/agencies/{slug}", "GET"),
    # 機關活動頁只公開已發布機關中的公開活動。
    ("/agencies/{slug}/activities/{project_id}", "GET"),
    ("/agencies/council-proposals/{proposal_id}", "GET"),
    ("/agencies/calendar", "GET"),
    # 公開首頁行事曆用登入者的機關資料標示相關活動；匿名請求回傳空清單。
    ("/agencies/calendar/audience", "GET"),
    ("/agencies/calendar.ics", "GET"),
    ("/site/link-categories", "GET"),
    ("/site/links", "GET"),
    ("/site/officers", "GET"),
    ("/site/pages", "GET"),
    ("/site/pages/{slug}", "GET"),
    # 匿名文章閱讀統計；公開頁面需能在未登入時記錄瀏覽。
    ("/site/pages/{slug}/view", "POST"),
    ("/site/public", "GET"),
    # 公開官網圖片需支援未登入頁面與 Markdown 文章直接載入。
    ("/site/public/images/{storage_key:path}", "GET"),
    # 現場抽獎：入口由活動碼、驗證碼或 session token 保護，不使用平台登入。
    ("/raffles/ping", "GET"),
    ("/raffles/session", "GET"),
    ("/raffles/join", "POST"),
    ("/raffles/draw", "POST"),
    ("/raffles/next", "POST"),
    # 角色視角導覽（僅允許公開與學生視角，端點本身不需登入）
    ("/navigation-profiles/{profile_key}", "GET"),
    # 系統狀態（公開，供監控用）
    ("/system/access-status", "GET"),
    ("/system/maintenance", "GET"),
    ("/system/module-status", "GET"),
    # Google Tasks OAuth callback（需 state token，安全性由 OAuth flow 保證）
    ("/user/google-tasks/callback", "GET"),
}


def _flatten_deps(dependant, seen: set | None = None) -> list:
    """遞迴展開 FastAPI dependant 樹，回傳所有 callable。"""
    if seen is None:
        seen = set()
    key = id(dependant)
    if key in seen:
        return []
    seen.add(key)
    result = [dependant.call] if dependant.call else []
    for sub in dependant.dependencies:
        result.extend(_flatten_deps(sub, seen))
    return result


def _classify_route(route: RouteContext) -> str:
    """回傳路由的保護等級字串。"""
    calls = _flatten_deps(route.dependant)
    if any(
        isinstance(c, (PermissionChecker, AnyPermissionChecker, OrgScopedPermissionChecker))
        for c in calls
    ):
        return "PERMISSION"
    if any(
        isinstance(c, ApiScopeChecker) or c is api_key_required or c is require_performance_token
        for c in calls
    ):
        return "API_KEY"
    if get_current_active_user in calls:
        return "LOGIN"
    return "PUBLIC"


def _iter_api_routes(routes: Sequence[BaseRoute | RouteContext]) -> list[RouteContext]:
    """列出 include_router 展開後的 API 路由，保留實際掛載路徑與依賴。"""
    return [
        route_context
        for route_context in iter_route_contexts(routes)
        if isinstance(route_context.original_route, APIRoute)
    ]


def test_all_public_routes_are_declared() -> None:
    """任何完全公開的路由都必須在 KNOWN_PUBLIC_ROUTES 白名單中。

    測試失敗代表：有新端點沒加認證，或者忘了把刻意公開的路由加入白名單。
    兩者都需要開發者主動審查後決定。
    """
    undeclared: list[str] = []

    for route in _iter_api_routes(list(app.routes)):
        if _classify_route(route) != "PUBLIC":
            continue
        for method in sorted(route.methods):
            key = (route.path, method)
            if key not in KNOWN_PUBLIC_ROUTES:
                undeclared.append(f"  {method} {route.path}")

    if undeclared:
        routes_str = "\n".join(sorted(undeclared))
        pytest.fail(
            f"以下路由完全無需認證，但未在 KNOWN_PUBLIC_ROUTES 白名單中宣告：\n"
            f"{routes_str}\n\n"
            f"若刻意公開，請將 (path, method) 加入 test_permission_matrix.py 的 KNOWN_PUBLIC_ROUTES。\n"
            f"若非刻意，請在 router 中加上 `dependencies=[Depends(require_permission(...))]`。"
        )


def test_known_public_routes_all_exist() -> None:
    """白名單中的路由必須真實存在於 app 中（防止白名單腐化）。"""
    existing: set[tuple[str, str]] = set()
    for route in _iter_api_routes(list(app.routes)):
        for method in route.methods:
            existing.add((route.path, method))

    stale = KNOWN_PUBLIC_ROUTES - existing
    if stale:
        stale_str = "\n".join(f"  {m} {p}" for p, m in sorted(stale))
        pytest.fail(f"KNOWN_PUBLIC_ROUTES 白名單中有已不存在的路由（可安全刪除）：\n{stale_str}")


def test_permission_coverage_report() -> None:
    """列出各保護等級的數量（不斷言，僅作報告用途）。"""
    counts: dict[str, int] = {
        "PERMISSION": 0,
        "API_KEY": 0,
        "LOGIN": 0,
        "PUBLIC": 0,
    }
    for route in _iter_api_routes(list(app.routes)):
        level = _classify_route(route)
        counts[level] += len(route.methods)

    total = sum(counts.values())
    print(f"\n權限矩陣統計（共 {total} 個端點）：")
    for level, count in counts.items():
        pct = count / total * 100 if total else 0
        print(f"  {level:12s} {count:4d}  ({pct:.1f}%)")
