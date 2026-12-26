"""Judgments from Jev (TypeSafe), decision in code.

Question wording and thresholds live only here. Thresholds were calibrated on
jev-1.16.0; check them again before changing the model.
"""
import json
import time
import urllib.error
import urllib.request

MODEL = "jev-1.16.0"
VULNERABILITY_REMOVE = 0.85
VULNERABILITY_REVIEW = 0.30
OWNER_DATA_REVIEW = 0.60
PEOPLE = 3  # distinct e-mail and public IP addresses
# UTF-8 bytes: a token is at least one byte, so a chunk plus title and question stays under the
# 32k-token per-question context (docs.typesafe.ai/models) in any script.
CHUNK, OVERLAP = 24000, 500
BUDGET, TIMEOUT = 60, 15  # seconds: all chunks together, one request

PROJECT = ("Sellf is an open-source, self-hosted platform for selling digital products "
           "(Next.js, Supabase, Stripe). Its public GitHub repository receives issues, "
           "pull requests and comments from anyone.")
VULNERABILITY = {
    "type": "noul",
    "instructions": "Does `submission` describe a specific security weakness in this project's code "
                    "or configuration: how to trigger it, or which protection it gets around?",
    "criteria": {
        "true": "Points at a concrete way someone could read, change or obtain what they are not "
                "allowed to, for example access without permission, another user's data, a product "
                "without paying, injected code, or an exposed secret",
        "false": "An ordinary bug, crash, error message, performance problem, setup question, feature "
                 "request, translation, dependency update or release note, even when it mentions "
                 "security terms, API routes or source files",
    },
}
OWNER_QUESTION = ("Does `submission` reveal private details of the project maintainer's own "
                  "infrastructure or internal work?")
OWNER_CRITERIA = {
    "true": "Names the maintainer's internal or test servers, server addresses, internal task "
            "numbers, private notes, client shops, or file paths from the maintainer's computer",
    "false": "No such details. A reporter's own paths, e-mail, domain, server address or logs are "
             "not the maintainer's data; public product domains and documentation are not private",
}

QUESTIONS = {"vulnerability": VULNERABILITY,
             "owner_data": {"type": "noul", "instructions": OWNER_QUESTION, "criteria": OWNER_CRITERIA}}


def post(payload, key, timeout):
    request = urllib.request.Request(
        "https://api.typesafe.ai/v1/systemone", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json",
                 "User-Agent": "public-text-guard"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if error.code not in (429, 529) or attempt == 2:
                raise
            time.sleep(2 ** attempt)


def ask(title, body, key, send=post):
    """Highest probability of each judgment over the chunks of a long text.

    Raises unless every chunk was judged within the budget. The maintainer's private
    patterns are matched locally and never sent.
    """
    result, data, deadline = {}, body.encode("utf-8", "replace"), time.monotonic() + BUDGET
    for start in range(0, max(len(data) - OVERLAP, 1), CHUNK - OVERLAP):
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("Jev budget spent")
        answers = send({"model": MODEL, "questions": QUESTIONS, "state": {
            "project": PROJECT,
            "submission": {"title": title, "body": data[start:start + CHUNK].decode("utf-8", "ignore")}}},
            key, min(TIMEOUT, left))["answers"]
        for name in QUESTIONS:
            result[name] = max(result.get(name, 0.0), float(answers[name]["noul"]))
    return result


def decide(hits, answers, failed=False):
    """Truth table: 'remove', 'review' (private copy and label) or 'keep'.

    `hits` come from the deterministic scanner; `answers` is None when Jev was not asked
    or, with `failed`, when it did not judge the whole text.
    """
    categories = {category for category, _, _ in hits}
    if "secret" in categories:
        return "remove"
    private = any(rule.startswith("private-") for _, rule, _ in hits)
    doubtful = private or "possible-secret" in categories
    # Several different people's addresses look like a pasted log; one is how to reach the reporter.
    personal = len({fragment.lower() for _, rule, fragment in hits if rule in ("email", "public-ip")}) >= PEOPLE
    if answers is None:
        return "review" if failed or doubtful or personal or "security" in categories else "keep"
    if answers["vulnerability"] >= VULNERABILITY_REMOVE:
        return "remove"
    if (answers["vulnerability"] >= VULNERABILITY_REVIEW
            or answers["owner_data"] >= OWNER_DATA_REVIEW or doubtful or personal):
        return "review"
    return "keep"
