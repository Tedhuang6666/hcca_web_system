#!/usr/bin/env python3
"""Print path-aware security review prompts; this is not a security verdict."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from collections import defaultdict

PATH_RULES = (
    (
        "router",
        re.compile(r"^apps/api/src/api/routers/"),
        (
            "確認 router 層宣告適當的 require_permission(...)；公開端點須明確說明例外。",
            "確認 service 仍檢查物件擁有者、組織／班級範圍與狀態轉移，避免 IDOR。",
            "新行為需有成功、未授權／禁止存取及跨使用者／組織回歸案例。",
        ),
        (
            "apps/api/tests/test_rbac.py",
            "apps/api/tests/test_idor.py",
            "apps/api/tests/test_permission_matrix.py",
        ),
    ),
    (
        "service",
        re.compile(r"^apps/api/src/services/"),
        (
            "確認 service 保留物件歸屬、組織範圍與狀態轉移檢查；router RBAC 不取代資料隔離。",
            "確認業務資料使用 AsyncSession，async request path 沒有阻塞 I/O。",
        ),
        ("apps/api/tests/test_idor.py", "apps/api/tests/test_permission_matrix.py"),
    ),
    (
        "auth",
        re.compile(
            r"(?:^|/)(?:auth|security|mfa|sessions?|api[-_]?keys?|permissions?)(?:/|[-_.])", re.I
        ),
        (
            "檢查到期、撤銷、重播、issuer／audience 與權限邊界；登入成功不自動授予其他資源權限。",
            "驗證未授權、撤銷後及跨使用者案例，並保留既有安全控制。",
        ),
        (
            "apps/api/tests/test_auth_flows.py",
            "apps/api/tests/test_rbac.py",
            "apps/api/tests/test_mfa_service.py",
        ),
    ),
    (
        "webhook",
        re.compile(r"webhook|callback|discord|line[-_/]|line_bot", re.I),
        ("確認簽章在解析或處理 payload 前驗證；可用時拒絕過期／重播請求並 fail closed。",),
        ("apps/api/tests/test_line_webhook_router.py", "apps/api/tests/test_webhook_service.py"),
    ),
    (
        "file",
        re.compile(r"upload|attachment|(?:^|[/_-])files?(?:[/_.-]|$)|export|import", re.I),
        ("確認檔案大小／類型限制、檔名清理、路徑穿越防護、授權及安全 Content-Type。",),
        (
            "apps/api/tests/test_documents_attachments_router.py",
            "apps/api/tests/test_uploads_static.py",
        ),
    ),
    (
        "outbound-url",
        re.compile(r"url|proxy|fetch|http|integration|metadata|preview", re.I),
        (
            "若伺服器會連線至輸入或儲存的 URL，確認 allowlist 並拒絕 loopback、link-local、private-network 目標。",
        ),
        ("apps/api/tests/test_security.py", "apps/api/tests/test_security_hardening.py"),
    ),
    (
        "sensitive-data",
        re.compile(r"log|audit|analytics|metrics|backup|report", re.I),
        (
            "確認日誌與公開／分析／備份輸出不含 token、MFA secret、cookie、學生個資、陳情內容或投票選擇。",
        ),
        ("apps/api/tests/test_security.py", "apps/api/tests/test_security_hardening.py"),
    ),
    (
        "data-boundary",
        re.compile(r"^apps/api/(?:alembic/|src/models/)|^libs/shared/src/"),
        ("確認 schema／資料約束維持組織與資源邊界，migration 可升級且保留既有資料保護。",),
        ("apps/api/tests/test_idor.py", "apps/api/tests/test_security.py"),
    ),
    (
        "public-boundary",
        re.compile(r"public|websocket|search|organization|orgs?", re.I),
        ("確認公開 API、WebSocket、搜尋等入口仍套用組織／角色範圍與最小揭露原則。",),
        ("apps/api/tests/test_search_input_security.py", "apps/api/tests/test_idor.py"),
    ),
)

DIFF_RULES = (
    (
        "route-decorator",
        re.compile(r"^\+\s*@\w*router\.(?:get|post|put|patch|delete|websocket)\b", re.I),
        "新增 API route：確認 router 權限依賴及資源歸屬檢查，並補未授權／禁止存取案例。",
        ("apps/api/tests/test_rbac.py", "apps/api/tests/test_idor.py"),
    ),
    (
        "sensitive-log",
        re.compile(
            r"^\+.*(?:logger|logging|print)\b.*"
            r"(?:token|secret|password|cookie|student|petition|ballot|authorization)",
            re.I,
        ),
        "新增日誌可能包含敏感欄位：確認輸出已去識別化且不含機密或個資。",
        ("apps/api/tests/test_security.py",),
    ),
    (
        "outbound-call",
        re.compile(r"^\+.*(?:requests\.|httpx\.|urlopen\(|aiohttp\.|fetch\()", re.I),
        "新增網路請求：確認 URL 來源、SSRF allowlist、timeout、redirect 與 async 非阻塞要求。",
        ("apps/api/tests/test_security.py", "apps/api/tests/test_security_hardening.py"),
    ),
    (
        "upload-call",
        re.compile(r"^\+.*(?:UploadFile|FileResponse|send_file|File\()", re.I),
        "新增檔案處理：確認大小／類型、檔名、路徑、授權及安全 Content-Type。",
        ("apps/api/tests/test_documents_attachments_router.py",),
    ),
)


def git_output(*args: str, input_text: str | None = None) -> str:
    result = subprocess.run(
        ["git", *args], check=False, capture_output=True, text=True, input=input_text
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "git command failed")
    return result.stdout


def empty_tree_ref() -> str:
    return git_output("hash-object", "-t", "tree", "--stdin", input_text="").strip()


def changed_paths(args: argparse.Namespace) -> tuple[str, str, list[str], bool]:
    staged = args.staged
    if args.base:
        for name, value in (("--base", args.base), ("--head", args.head)):
            if not re.fullmatch(r"[0-9a-fA-F]{40}|[0-9a-fA-F]{64}", value):
                raise RuntimeError(f"{name} must be a full Git commit SHA")
        base = args.base
        empty_base = bool(re.fullmatch(r"0+", base))
        if empty_base:
            base = empty_tree_ref()
        head = args.head
        if not empty_base:
            git_output("cat-file", "-e", f"{base}^{{commit}}")
        git_output("cat-file", "-e", f"{head}^{{commit}}")
        diff_args = [base, head]
    elif staged:
        base, head = "index", "staged"
        diff_args = ["--cached"]
    else:
        base, head = "HEAD", "working tree"
        diff_args = ["HEAD"]

    output = git_output(
        "diff", "--no-renames", "--diff-filter=ACMRD", "--name-only", "-z", *diff_args, "--"
    )
    paths = sorted({path for path in output.split("\0") if path})
    return base, head, paths, staged


def diff_for_path(base: str, head: str, path: str, staged: bool) -> str:
    if staged:
        diff_args = ["--cached"]
    elif base == "HEAD" and head == "working tree":
        diff_args = ["HEAD"]
    else:
        diff_args = [base, head]
    return git_output("diff", "--no-ext-diff", "--unified=0", *diff_args, "--", path)


def collect_reviews(paths: list[str], diffs: dict[str, str]) -> dict[str, dict[str, set[str]]]:
    reviews: dict[str, dict[str, set[str]]] = defaultdict(
        lambda: {"files": set(), "notes": set(), "tests": set()}
    )
    for path in paths:
        if path == "scripts/security-review.py":
            continue
        for key, pattern, notes, tests in PATH_RULES:
            if pattern.search(path):
                reviews[key]["files"].add(path)
                reviews[key]["notes"].update(notes)
                reviews[key]["tests"].update(tests)
        for key, pattern, note, tests in DIFF_RULES:
            if pattern.search(diffs[path]):
                reviews[key]["files"].add(path)
                reviews[key]["notes"].add(note)
                reviews[key]["tests"].update(tests)
    return reviews


def render(base: str, head: str, reviews: dict[str, dict[str, set[str]]]) -> str:
    lines = [
        "## 自動化安全覆核提示",
        f"變更範圍：`{base}` → `{head}`",
        "依檔案路徑與新增 diff 樣式產生清單；不代表掃描通過或安全結論。",
    ]
    if not reviews:
        lines.append("未偵測到本規則涵蓋的安全敏感路徑或程式樣式。")
        return "\n".join(lines)

    for key in sorted(reviews):
        item = reviews[key]
        lines.extend((f"\n### {key}", "變更檔案："))
        lines.extend(f"- `{path}`" for path in sorted(item["files"]))
        lines.append("覆核項目：")
        lines.extend(f"- {note}" for note in sorted(item["notes"]))
        if item["tests"]:
            lines.append("相關回歸測試參考：")
            lines.extend(f"- `{path}`" for path in sorted(item["tests"]))
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--base", help="Full Git base commit SHA; compare it with --head")
    source.add_argument("--staged", action="store_true", help="Review staged changes")
    parser.add_argument("--head", help="Full Git head commit SHA (required with --base)")
    parser.add_argument(
        "--github-summary", action="store_true", help="Append report to GITHUB_STEP_SUMMARY"
    )
    args = parser.parse_args()
    if bool(args.base) != bool(args.head):
        parser.error("--base and --head must be supplied together")
    if args.github_summary and not os.environ.get("GITHUB_STEP_SUMMARY"):
        parser.error("--github-summary requires GITHUB_STEP_SUMMARY")

    try:
        base, head, paths, staged = changed_paths(args)
        diffs = {path: diff_for_path(base, head, path, staged) for path in paths}
    except RuntimeError as error:
        print(f"安全覆核清單產生失敗：{error}", file=sys.stderr)
        return 2

    report = render(base, head, collect_reviews(paths, diffs))
    print(report)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if args.github_summary and summary_path:
        with open(summary_path, "a", encoding="utf-8") as summary:
            summary.write(report + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
