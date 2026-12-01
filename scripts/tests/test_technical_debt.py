from __future__ import annotations

import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "technical_debt", Path(__file__).resolve().parents[1] / "check-technical-debt.py"
)
assert spec and spec.loader
technical_debt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(technical_debt)


class DebtGateTests(unittest.TestCase):
    def test_distinguishes_database_calls_from_unrelated_methods(self) -> None:
        result = technical_debt.python_metrics(
            "async def example(session, request):\n"
            "    await session.execute(query)\n"
            "    request.get('header')\n"
            "    await session.commit()\n",
            router=True,
            service=False,
        )
        self.assertEqual(result, {"router_db_calls": 1, "commits": 1})

    def test_new_files_cannot_reintroduce_removed_debt(self) -> None:
        self.assertEqual(
            technical_debt.increases({"new.py": {"commits": 1}}, {}),
            ["new.py: commits 0 -> 1"],
        )
        self.assertEqual(
            technical_debt.increases({"old.py": {"commits": 1}}, {"old.py": {"commits": 2}}),
            [],
        )

    def test_allows_small_frontend_debt_increases_but_rejects_excess(self) -> None:
        baseline = {"page.tsx": {"lines_over_600": 100, "inline_styles": 2}}
        self.assertEqual(
            technical_debt.increases(
                {"page.tsx": {"lines_over_600": 150, "inline_styles": 7}},
                baseline,
            ),
            [],
        )
        self.assertEqual(
            technical_debt.increases({"page.tsx": {"lines_over_600": 151}}, baseline),
            ["page.tsx: lines_over_600 100 -> 151"],
        )
        self.assertEqual(
            technical_debt.increases({"page.tsx": {"inline_styles": 8}}, baseline),
            ["page.tsx: inline_styles 2 -> 8"],
        )

    def test_detects_catches_and_fastapi_leaks_but_allows_specific_errors(self) -> None:
        result = technical_debt.python_metrics(
            "from fastapi import HTTPException\n"
            "try:\n    run()\nexcept ValueError:\n    raise\n"
            "try:\n    run()\nexcept Exception:\n    pass\n",
            router=False,
            service=True,
        )
        self.assertEqual(result, {"broad_except": 1, "service_http_exception": 1})

    def test_task_owned_commit_is_exempt_but_broad_exceptions_are_still_counted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "--quiet"], cwd=root, check=True)

            task_file = root / "apps/api/src/api/services/site_tasks.py"
            task_file.parent.mkdir(parents=True)
            task_file.write_text(
                "async def run(session):\n"
                "    try:\n"
                "        await session.commit()\n"
                "    except Exception:\n"
                "        raise\n",
                encoding="utf-8",
            )
            service_file = root / "apps/api/src/api/services/site.py"
            service_file.write_text(
                "async def update(session):\n    await session.commit()\n", encoding="utf-8"
            )

            current = technical_debt.collect(root)

        self.assertEqual(current["apps/api/src/api/services/site_tasks.py"], {"broad_except": 1})
        self.assertEqual(current["apps/api/src/api/services/site.py"], {"commits": 1})


if __name__ == "__main__":
    unittest.main()
