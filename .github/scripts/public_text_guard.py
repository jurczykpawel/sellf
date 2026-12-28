#!/usr/bin/env python3
"""Deterministic scanner for text that is about to become public on GitHub.

stdin: text. exit 0 = clean; exit 1 = hits (rule, masked fragment) on stdout.
Private patterns (one regex per line) come from `<this file>.private.txt` and/or
the PUBLIC_GUARD_PRIVATE_PATTERNS environment variable; they are never published.
`--sync DEST` writes a byte copy of this file. Repository copies are generated that
way: edit the canonical scanner and re-sync, never the copy.
"""
import ipaddress
import os
import re
import sys
from pathlib import Path

SECRETS = {
    "stripe-key": r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{24,}",
    "private-key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "aws-key": r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b",
    "github-token": r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,})",
    "slack-token": r"\bxox[abprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com/services/T\w+/B\w+/\w+",
    "cloudflare-token": r"\bcf(?:ut|at|k)_[A-Za-z0-9]{32,}",
    "sellf-api-key": r"\bsf_(?:live|test)_[A-Za-z0-9]{32,}",
    "supabase-secret-key": r"\bsb_secret_[\w-]{20,}",
}
# No recognisable prefix: often a date, a version or a public key, so never proof on their own.
POSSIBLE_SECRETS = {
    "jwt": r"\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}",
    "cloudflare-assignment":
        r"(?i:(?:cloudflare|\bcf)[_ -]?(?:api[_ -]?)?(?:token|key))[\"' ]*[=:][\"' ]*[\w-]{37,}",
}
# Signatures of the anon and service_role keys, and the secret key, every local `supabase start` prints.
SUPABASE_DEMO = ("CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0",
                 "EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU",
                 "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz")
ASSIGNMENT = re.compile(
    r"(?i)(?:password|passwd|secret|token|api[_-]?key)[\"']?\s*[=:]\s*[\"']?([^\s\"'<>$`{}(),;]{8,})")
PLACEHOLDER = re.compile(
    r"(?i)your|example|placeholder|changeme|dummy|xxxx|\*\*\*|\.\.\.|redacted|test[-_]?(?:pass|secret|token)")

INTERNAL = {
    "local-path": r"/Users/(?!runner/)[\w.-]+/",
    "priv-path": r"(?<![\w.-])priv/",
    "task-id": r"\bW\d{3,4}[a-z]?\b|\bZ-\d{4,}\b",
    "ip-dns-host": r"(?<![\d.])(?!192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|127\.)"
    r"(?:\d{1,3}[.-]){3}\d{1,3}\.(?:sslip|nip)\.io\b",
}
IPV4 = re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)")
PUBLIC_RESOLVERS = {"1.1.1.1", "1.0.0.1", "8.8.8.8", "8.8.4.4", "9.9.9.9"}
EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}\b")
ALLOWED_EMAIL = re.compile(
    r"(?i)^(?:no-?reply@.*|git@github\.com|support@github\.com|.*@users\.noreply\.github\.com"
    r"|.*@(?:.*\.)?(?:example\.(?:com|org|net)|test|local|invalid|yourdomain\.com|domain\.com))$")

PHRASES = re.compile(
    r"(?i)\b(?:auth(?:entication|orization)?[ -]bypass|bypass(?:es|ed|ing)?|exploit\w*|XSS"
    r"|SQL[ -]?injection|CSRF|SSRF|IDOR|RCE|privilege[ -]escalation|RLS|leak(?:s|ed|ing)?"
    r"|vulnerabilit\w+|podatno\w+|obej(?:ść|sc|ście|scie|ścia|scia|chodz\w+)|wyciek\w*)\b")
CONTEXT = re.compile(
    r"(?<![\w-])src/[\w\[\]().-]|(?<![\w.])/api/[\w\[\]-]|supabase/migrations/"
    r"|\bSECURITY DEFINER\b|\bpublic\.\w+\s*\(|\b[a-z]+(?:_[a-z0-9]+)+\(\)")
NEARBY = 600
ADVISORY = ("security: do not publish this. Report it privately as a Security Advisory "
            "(gh api repos/<owner>/<repo>/security-advisories or "
            "https://github.com/<owner>/<repo>/security/advisories/new), or keep it in private notes.")


def private_patterns():
    text = os.environ.get("PUBLIC_GUARD_PRIVATE_PATTERNS", "")
    path = Path(__file__).resolve()
    path = path.with_name(path.name + ".private.txt")
    if path.is_file():
        text += "\n" + path.read_text(encoding="utf-8")
    lines = (line.strip() for line in text.splitlines())
    return [line for line in lines if line and not line.startswith("#")]


def mask(value):
    value = " ".join(value.split())
    return value[:4] + "…" + (value[-2:] if len(value) > 10 else "") + f" ({len(value)} zn.)"


def is_public_ip(value):
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return False
    shared = ip in ipaddress.ip_network("100.64.0.0/10")  # Tailscale / CGNAT
    return value not in PUBLIC_RESOLVERS and not ip.is_multicast and (ip.is_global or shared)


def scan(text):
    """Return a list of (category, rule, fragment)."""
    hits = []
    for category, rules in (("secret", SECRETS), ("possible-secret", POSSIBLE_SECRETS),
                            ("internal", INTERNAL)):
        for rule, pattern in rules.items():
            hits += [(category, rule, m.group()) for m in re.finditer(pattern, text)
                     if not m.group().endswith(SUPABASE_DEMO) and "xxxx" not in m.group().lower()]
    for m in ASSIGNMENT.finditer(text):
        value = m.group(1).rstrip(".:")
        if (re.search(r"\d", value) and re.search(r"[A-Za-z]", value)
                and not PLACEHOLDER.search(value) and not value.startswith(("process.env", "sha256:"))
                and not value.endswith(SUPABASE_DEMO)):
            hits.append(("possible-secret", "credential-assignment", value))
    hits += [("internal", "public-ip", m.group()) for m in IPV4.finditer(text) if is_public_ip(m.group())]
    hits += [("internal", "email", m.group()) for m in EMAIL.finditer(text)
             if not ALLOWED_EMAIL.match(m.group())]
    for number, pattern in enumerate(private_patterns(), 1):
        hits += [("internal", f"private-{number}", m.group())
                 for m in re.finditer(pattern, text, re.IGNORECASE)]
    for m in PHRASES.finditer(text):
        if CONTEXT.search(text[max(0, m.start() - NEARBY):m.end() + NEARBY]):
            hits.append(("security", "vulnerability-description", m.group()))
    return list(dict.fromkeys(hits))


def report(hits):
    lines = []
    for category, rule, fragment in hits:
        shown = fragment if category == "security" else mask(fragment)
        lines.append(f"- [{category}] {rule}: {shown}")
    if any(category == "security" for category, _, _ in hits):
        lines.append(ADVISORY)
    return "\n".join(lines)


def main(argv):
    if argv[:1] == ["--sync"] and len(argv) == 2:
        Path(argv[1]).write_bytes(Path(__file__).resolve().read_bytes())
        return 0
    if argv:
        print(__doc__, file=sys.stderr)
        return 2
    hits = scan(sys.stdin.buffer.read().decode("utf-8", "replace"))
    if hits:
        print(report(hits))
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
