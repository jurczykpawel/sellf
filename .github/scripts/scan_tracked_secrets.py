"""Fail when a tracked file holds a key the public text guard recognises. Prints no values."""
import subprocess
import sys

from public_text_guard import scan

# Test values and format examples; a new file needs its own line here.
ALLOWED = {
    # PEM header in form texts and documentation, or as a stub in tests
    *((path, "private-key") for path in (
        "admin-panel/src/lib/actions/license-config.ts", "admin-panel/src/messages/en.json",
        "admin-panel/src/messages/pl.json", "admin-panel/tests/unit/license-config-pro-gate.test.ts",
        "admin-panel/tests/unit/license-keys/license-config.test.ts",
        "docs-site/src/content/docs/license-integration.md",
        "docs-site/src/content/docs/pl/license-integration.md")),
    *((path, "stripe-key") for path in (
        "admin-panel/tests/stripe-wizard.spec.ts", "admin-panel/tests/unit/actions/stripe-env-source.test.ts",
        "admin-panel/tests/unit/stripe-test-key-guard.test.ts",
        "docs-site/src/content/docs/stripe-testing-guide.md")),
    ("admin-panel/tests/api/auth.test.ts", "sellf-api-key"),
    ("admin-panel/tests/api/users-rbac.test.ts", "sellf-api-key"),
}


def main():
    found = 0
    names = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout.split(b"\0")
    for name in filter(None, (raw.decode() for raw in names)):
        try:
            with open(name, encoding="utf-8") as handle:
                text = handle.read()
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue  # binary files, deleted files and submodules
        for rule in sorted({rule for category, rule, _ in scan(text) if category == "secret"}):
            if (name, rule) not in ALLOWED:
                print(f"{name}: {rule}")
                found = 1
    return found


if __name__ == "__main__":
    sys.exit(main())
