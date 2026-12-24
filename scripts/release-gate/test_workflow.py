from pathlib import Path
import re
import unittest
from unittest.mock import patch

import all as gate


ROOT = Path(__file__).resolve().parents[2]


class WorkflowContractTests(unittest.TestCase):
    def test_workflow_boundaries(self):
        workflow = (ROOT / ".github/workflows/release-gate.yml").read_text()
        self.assertRegex(workflow, r"\non:\n  workflow_dispatch:")
        self.assertNotRegex(workflow, r"(?m)^  (pull_request\w*|push|schedule|workflow_call):")
        self.assertRegex(workflow, r"\npermissions:\n  contents: read\n")
        self.assertEqual(workflow.count("permissions:"), 1)
        jobs = dict(re.findall(r"(?ms)^  ([\w-]+):\n(.*?)(?=^  [\w-]+:\n|\Z)", workflow.split("\njobs:\n")[1]))
        self.assertEqual([name for name, job in jobs.items() if "secrets." in job], ["checks", "stripe"])
        self.assertEqual(
            set(re.findall(r"secrets\.(\w+)", workflow)),
            {
                "STRIPE_SANDBOX_SECRET_KEY",
                "STRIPE_SANDBOX_PUBLISHABLE_KEY",
                "STRIPE_SANDBOX_ACCOUNT_ID",
                "RELEASE_GATE_TUNNELS",
            },
        )
        self.assertNotIn("vars.STRIPE_SANDBOX_", workflow)
        self.assertEqual([name for name, job in jobs.items() if "environment:" in job], ["checks", "stripe"])
        self.assertIn("environment: release-gate", jobs["stripe"])
        self.assertIn("environment: release-gate", jobs["checks"])
        # Each lane gets a secret only if its code reads it; the conditions in the YAML follow all.py.
        def given(job, name, lane):
            expression = re.search(rf"\n          {name}: \$\{{\{{ (.+) \}}\}}\n", jobs[job]).group(1)
            expression = expression.replace("&&", "and").replace("||", "or")
            expression = re.sub(r"startsWith\(matrix\.lane, ('\w+')\)", r"lane.startswith(\1)", expression)
            expression = re.sub(r"secrets\.\w+|github\.token", "'key'", expression.replace("matrix.lane", "lane"))
            return eval(expression, {"lane": lane})

        with patch.dict(gate.os.environ, {"RC_GATE_ONLY_SPEC": ""}):
            lanes = {"checks": gate.matrix(False)["lane"], "stripe": gate.matrix(True)["lane"]}
        with patch.dict(gate.os.environ, {"RC_GATE_ONLY_SPEC": "tests/a.spec.ts"}):
            lanes["checks"] += gate.matrix(False)["lane"]
        for job, names in lanes.items():
            for lane in names:
                with self.subTest(lane=lane):
                    self.assertEqual(given(job, "RELEASE_GATE_TUNNELS", lane), "key" if gate.uses_tunnels(lane) else "")
                    if job == "checks":  # second.py hands the token to the upgrade rehearsal
                        self.assertEqual(given(job, "RC_GATE_GITHUB_TOKEN", lane), "key" if lane == "second" else "")
        self.assertEqual(workflow.count("secrets.RELEASE_GATE_TUNNELS"), 2)
        self.assertEqual(workflow.count("github.token"), 1)
        self.assertRegex(jobs["stripe"], r"\n    strategy:\n(?:      [^\n]+\n)*      max-parallel: 1\n")
        self.assertEqual(workflow.count("oven-sh/setup-bun@"), workflow.count("no-cache: true"))
        for action in re.findall(r"(?m)^\s*(?:- )?uses: (.+)$", workflow):
            self.assertRegex(action, r"^[\w/-]+@[a-f0-9]{40} # v\d")
        self.assertEqual(workflow.count("actions/checkout@"), workflow.count("persist-credentials: false"))
        self.assertNotRegex(workflow, r"(?m)^\s*(?:printenv|env\s*$|set -x)")
        self.assertIn('run: python3 -B gate/scripts/release-gate/validate_receipt.py', workflow)
        self.assertRegex(jobs["inventory"], r"(?m)^      - &validate-receipt\n(?s:.*?)^      - name: Upload")
        self.assertRegex(jobs["checks"], r"\n      - \*validate-receipt\n      - &lane-failure\n")
        self.assertRegex(jobs["stripe"], r"\n      - \*validate-receipt\n      - \*lane-failure\n")
        self.assertRegex(jobs["gate-result"], r"\n      - \*validate-receipt\n      - name: Upload")
        # Receipts upload only on failure; the one other upload is opt-in PNG baselines from the sections lane.
        self.assertEqual(
            workflow.count("upload-artifact@") - 1,
            workflow.count("if: failure() && steps.receipt.outcome == 'success'"),
        )
        self.assertIn("if: always() && inputs.snapshots && matrix.lane == 'sections'", jobs["checks"])
        self.assertIn("path: ${{ runner.temp }}/release-gate/linux-snapshots/**/*.png", jobs["checks"])
        self.assertEqual(workflow.count("upload-artifact@"), workflow.count("retention-days: 3"))


if __name__ == "__main__":
    unittest.main()
