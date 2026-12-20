"""Moderate one GitHub event: keep a private copy of a flagged entry, then remove it.

Logs of a public repository are public: never print entry text or matched fragments.
"""
import json
import os
import sys
import urllib.error
import urllib.request

import public_text_guard_jev as jev
from public_text_guard import private_patterns, report, scan

TRUSTED = {"jurczykpawel", "dependabot[bot]", "github-actions[bot]"}
MODERATION_REPO = "jurczykpawel/sellf-moderation"
LABEL = "needs-review"
TEXT_LIMIT = 70000  # above GitHub's own 65536 characters per body
PLACEHOLDER = "_Removed automatically: it looked like it contained sensitive data or a vulnerability description._"


def api(method, path, token, payload=None):
    request = urllib.request.Request(
        "https://api.github.com" + path, method=method,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "User-Agent": "public-text-guard"})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
    return json.loads(body) if body else {}


def graphql(call, query, token, **variables):
    result = call("POST", "/graphql", token, {"query": query, "variables": variables})
    if result.get("errors"):
        raise RuntimeError("GraphQL error: " + str(result["errors"][0].get("type", "unknown")))
    return result


def entry_of(name, event):
    """The submitted text of the event, normalised."""
    comment = event.get("comment")
    parent = event.get("discussion") or event.get("issue") or event.get("pull_request") or {}
    item = comment or parent
    kind = {"issues": "issue", "pull_request_target": "pr", "issue_comment": "comment",
            "pull_request_review_comment": "review_comment", "discussion": "discussion",
            "discussion_comment": "discussion_comment"}[name]
    return {"kind": kind, "author": item["user"]["login"], "url": item["html_url"],
            "title": "" if comment else item.get("title") or "", "body": item.get("body") or "",
            "id": item["id"], "node_id": item["node_id"], "number": parent.get("number"),
            "parent_node_id": parent.get("node_id")}


def save(call, token, repo, entry, verdict):
    if not call("GET", f"/repos/{MODERATION_REPO}", token).get("private"):
        raise RuntimeError("the moderation repository is not private")
    original = entry["body"].replace("~~~~~", "~ ~~~~")
    text = (f"Author: `{entry['author']}`\nLink: {entry['url']}\nTitle: `{entry['title']}`\n\n"
            f"Findings:\n```\n{verdict}\n```\n\nOriginal:\n\n~~~~~\n{original}\n~~~~~\n")
    created = call("POST", f"/repos/{MODERATION_REPO}/issues", token,
                   {"title": f"[{repo}] {entry['kind']} by {entry['author']}", "body": text[:65000]})
    if len(text) > 65000:
        call("POST", f"/repos/{MODERATION_REPO}/issues/{created['number']}/comments", token,
             {"body": text[65000:]})


def redact(call, token, repo, kind, number):
    path = "pulls" if kind == "pr" else "issues"
    call("PATCH", f"/repos/{repo}/{path}/{number}", token,
         {"title": "Removed submission", "body": PLACEHOLDER, "state": "closed"})


def remove(call, token, repo, entry):
    kind = entry["kind"]
    if kind == "comment":
        call("DELETE", f"/repos/{repo}/issues/comments/{entry['id']}", token)
    elif kind == "review_comment":
        call("DELETE", f"/repos/{repo}/pulls/comments/{entry['id']}", token)
    elif kind == "pr":
        redact(call, token, repo, kind, entry["number"])
    elif kind == "issue":
        try:
            graphql(call, "mutation($id:ID!){deleteIssue(input:{issueId:$id}){clientMutationId}}",
                    token, id=entry["node_id"])
        except Exception:
            redact(call, token, repo, kind, entry["number"])
            raise RuntimeError("deleteIssue failed; the issue was redacted and closed, "
                               "its edit history is still visible: delete it by hand")
    else:
        mutation = "deleteDiscussion" if kind == "discussion" else "deleteDiscussionComment"
        graphql(call, f"mutation($id:ID!){{{mutation}(input:{{id:$id}}){{clientMutationId}}}}",
                token, id=entry["node_id"])


def notify(call, token, repo, entry):
    message = (f"@{entry['author']} your submission was removed automatically because it looked like it "
               "contained sensitive data or a vulnerability description. Please report vulnerabilities "
               f"privately: https://github.com/{repo}/security/advisories/new . "
               "A maintainer will review it in case this was a false alarm.")
    if entry["kind"] in ("comment", "review_comment", "pr"):
        call("POST", f"/repos/{repo}/issues/{entry['number']}/comments", token, {"body": message})
    elif entry["kind"] == "discussion_comment":
        graphql(call, "mutation($id:ID!,$body:String!){addDiscussionComment(input:{discussionId:$id,body:$body})"
                      "{clientMutationId}}", token, id=entry["parent_node_id"], body=message)
    else:  # the thread is gone: a closed notice reaches the author through the mention
        notice = call("POST", f"/repos/{repo}/issues", token,
                      {"title": "Submission removed automatically", "body": message})
        call("PATCH", f"/repos/{repo}/issues/{notice['number']}", token, {"state": "closed"})


def label(call, env, repo, entry):
    if entry["kind"].startswith("discussion"):
        return True  # discussions take no REST labels; the private copy is the record
    try:
        call("POST", f"/repos/{repo}/issues/{entry['number']}/labels",
             env.get("GITHUB_TOKEN", ""), {"labels": [LABEL]})
    except Exception as error:
        print(f"::error::labelling failed ({describe(error)})")
        return False
    return True


def judge(entry, hits, env, ask):
    """Jev's answers, or None. A secret is removed by the rule alone and never sent on."""
    key = env.get("TYPESAFE_API_KEY", "")
    if not key or any(category == "secret" for category, _, _ in hits):
        return None
    try:
        return ask(entry["title"], entry["body"], key, private_patterns())
    except Exception as error:
        print(f"::warning::Jev is unavailable ({describe(error)}); only the rules apply")
        return None


def moderate(name, event, env, call=api, ask=jev.ask):
    """Return the process exit code."""
    entry = entry_of(name, event)
    if entry["author"] in TRUSTED:
        return 0
    entry["title"] = entry["title"][:1000]
    text = (entry["title"] + "\n" + entry["body"])[:TEXT_LIMIT]
    hits = scan(text)
    answers = judge({**entry, "body": entry["body"][:TEXT_LIMIT]}, hits, env, ask)
    action = jev.decide(hits, answers)
    if action == "keep":
        return 0
    verdict = f"action: {action}\n" + (report(hits) if hits else "no rule hits")
    verdict += "\n" + ("jev: " + ", ".join(f"{k}={v:.2f}" for k, v in answers.items()) if answers
                       else "jev: not asked or unavailable")
    repo, token = env["GITHUB_REPOSITORY"], env.get("PUBLIC_GUARD_TOKEN", "")
    try:
        if not token:
            raise RuntimeError("PUBLIC_GUARD_TOKEN is not available")
        save(call, token, repo, entry, verdict)
    except Exception as error:
        print(f"::error::{entry['kind']} flagged but the private copy failed ({describe(error)}); nothing removed")
        label(call, env, repo, entry)
        return 1
    if action == "review":
        print(f"{entry['kind']} saved privately for review")
        return 0 if label(call, env, repo, entry) else 1
    try:
        remove(call, token, repo, entry)
        notify(call, token, repo, entry)
    except Exception as error:
        print(f"::error::{entry['kind']} saved privately, removal or reply failed ({describe(error)})")
        return 1
    print(f"{entry['kind']} flagged, saved privately and removed")
    return 0


def describe(error):
    if isinstance(error, urllib.error.HTTPError):
        return f"HTTP {error.code}"
    return str(error) if isinstance(error, RuntimeError) else type(error).__name__


if __name__ == "__main__":
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as handle:
        sys.exit(moderate(os.environ["GITHUB_EVENT_NAME"], json.load(handle), os.environ))
