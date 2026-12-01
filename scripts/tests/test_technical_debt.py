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
        source = """
async def update(db, session, client, unrelated):
    await db.execute("SELECT 1")
    await session.scalar("SELECT 1")
    await client.execute("request")
    await unrelated.get()
    await db.commit()
"""

        counts = technical_debt.python_metrics(source, router=True, service=True)

        self.assertEqual(counts, {"router_db_calls": 2, "commits": 1})

    def test_new_files_cannot_reintroduce_removed_debt(self) -> None:
        errors = technical_debt.increases({"new.py": {"commits": 1}}, {})

        self.assertEqual(errors, ["new.py: commits 0 -> 1"])

    def test_allows_small_frontend_debt_increases_but_rejects_excess(self) -> None:
        baseline = {"page.tsx": {"inline_styles": 1, "lines_over_600": 600}}
        allowed = {"page.tsx": {"inline_styles": 6, "lines_over_600": 650}}
        excessive = {"page.tsx": {"inline_styles": 7, "lines_over_600": 651}}

        self.assertEqual(technical_debt.increases(allowed, baseline), [])
        self.assertEqual(len(technical_debt.increases(excessive, baseline)), 2)

    def test_detects_catches_and_fastapi_leaks_but_allows_specific_errors(self) -> None:
        source = """
from fastapi import HTTPException

def service():
    try:
        pass
    except ValueError:
        raise
    except Exception:
        raise HTTPException()
    except:
        pass
"""

        counts = technical_debt.python_metrics(source, router=False, service=True)

        self.assertEqual(counts, {"broad_except": 2, "service_http_exception": 1})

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
