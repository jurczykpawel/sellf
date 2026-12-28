"""Moderate one GitHub event: keep a private copy of a flagged entry, then remove it.

Logs of a public repository are public: never print entry text or matched fragments.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import public_text_guard_jev as jev
from public_text_guard import report, scan

TRUSTED = {"jurczykpawel", "dependabot[bot]", "github-actions[bot]"}
MODERATION_REPO = "jurczykpawel/sellf-moderation"
LABEL = "needs-review"
TEXT_LIMIT = 70000  # above GitHub's own 65536 characters per body
REDACTED_TITLE = "Removed submission"
PLACEHOLDER = "_Removed automatically: it looked like it contained sensitive data or a vulnerability description._"
RUNS_PER_HOUR = 20  # per author; above it only the rules apply
WINDOW = 3600  # seconds: how far back runs are counted and the sweep reads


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


def literal(text):
    """`text` as a code block it cannot close: no run of five tildes is left in it."""
    return "~~~~~\n" + re.sub("~~~~(?=~)", "~~~~ ", text) + "\n~~~~~\n"


def save(call, token, repo, entry, verdict, once=False):
    """Copy the entry to the moderation repository; with `once`, not the same text twice."""
    if not call("GET", f"/repos/{MODERATION_REPO}", token).get("private"):
        raise RuntimeError("the moderation repository is not private")
    existing = next((issue for issue in
                     call("GET", f"/repos/{MODERATION_REPO}/issues?state=all&per_page=100", token)
                     if (issue.get("body") or "").split("\n")[1:2] == [f"Link: {entry['url']}"]), None)
    body = entry["body"]
    originals = [literal(body[start:start + 45000]) for start in range(0, max(len(body), 1), 45000)]
    number = existing and existing["number"]
    if once and existing:
        stored = [existing] + call("GET", f"/repos/{MODERATION_REPO}/issues/{number}/comments?per_page=100", token)
        if all(any((item.get("body") or "").endswith(part) for item in stored) for part in originals):
            return
    header = (f"Author: `{entry['author']}`\nLink: {entry['url']}\nTitle:\n{literal(entry['title'])}\n"
              f"Findings:\n```\n{verdict[:8000]}\n```\n\n")
    parts = [(header if index == 0 else "") + "Original:\n\n" + part for index, part in enumerate(originals)]
    if existing is None:  # one moderation issue per entry; later edits become its comments
        number = call("POST", f"/repos/{MODERATION_REPO}/issues", token,
                      {"title": f"[{repo}] {entry['kind']} by {entry['author']}",
                       "body": parts.pop(0)})["number"]
    for part in parts:
        call("POST", f"/repos/{MODERATION_REPO}/issues/{number}/comments", token, {"body": part})


def has_foreign_comments(call, token, repo, entry):
    """Whether deleting the thread would delete other people's words. Unknown counts as yes."""
    try:
        if entry["kind"] == "issue":
            comments = call("GET", f"/repos/{repo}/issues/{entry['number']}/comments?per_page=100", token)
            return len(comments) >= 100 or any(c["user"]["login"] != entry["author"] for c in comments)
        found = graphql(call, "query($id:ID!){node(id:$id){... on Discussion{comments(first:100){totalCount "
                              "nodes{author{login} replies{totalCount}}}}}}", token, id=entry["node_id"])
        comments = found["data"]["node"]["comments"]
        return comments["totalCount"] > 100 or any(
            (c["author"] or {}).get("login") != entry["author"] or c["replies"]["totalCount"]
            for c in comments["nodes"])
    except Exception as error:
        print(f"::warning::could not list the thread's comments ({describe(error)})")
        return True


def redact_discussion(call, token, repo, entry):
    graphql(call, "mutation($id:ID!,$title:String!,$body:String!){updateDiscussion(input:{discussionId:$id,"
                  "title:$title,body:$body}){clientMutationId}}", token,
            id=entry["node_id"], title=REDACTED_TITLE, body=PLACEHOLDER)
    graphql(call, "mutation($id:ID!){closeDiscussion(input:{discussionId:$id}){clientMutationId}}",
            token, id=entry["node_id"])


def redact(call, token, repo, kind, number):
    path = "pulls" if kind == "pr" else "issues"
    call("PATCH", f"/repos/{repo}/{path}/{number}", token,
         {"title": REDACTED_TITLE, "body": PLACEHOLDER, "state": "closed"})


def remove(call, token, repo, entry):
    kind = entry["kind"]
    if kind == "comment":
        call("DELETE", f"/repos/{repo}/issues/comments/{entry['id']}", token)
    elif kind == "review_comment":
        call("DELETE", f"/repos/{repo}/pulls/comments/{entry['id']}", token)
    elif kind == "commit_comment":
        call("DELETE", f"/repos/{repo}/comments/{entry['id']}", token)
    elif kind == "review":
        call("PUT", f"/repos/{repo}/pulls/{entry['number']}/reviews/{entry['id']}", token, {"body": PLACEHOLDER})
        print("::warning::review body was replaced; clear its edit history by hand")
        return True
    elif kind == "pr" or kind in ("issue", "discussion") and has_foreign_comments(call, token, repo, entry):
        if kind == "discussion":
            redact_discussion(call, token, repo, entry)
        else:
            redact(call, token, repo, kind, entry["number"])
        print(f"::warning::{kind} was redacted and closed instead of deleted; clear its edit history by hand")
        return True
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


def notify(call, token, repo, entry, kept=False):
    message = (f"@{entry['author']} your submission was removed automatically because it looked like it "
               "contained sensitive data or a vulnerability description. Please report vulnerabilities "
               f"privately: https://github.com/{repo}/security/advisories/new . "
               "A maintainer will review it in case this was a false alarm.")
    if entry["kind"] == "commit_comment":
        call("POST", f"/repos/{repo}/commits/{entry['commit']}/comments", token, {"body": message})
    elif entry["kind"] in ("comment", "review_comment", "pr", "review") or (kept and entry["kind"] == "issue"):
        call("POST", f"/repos/{repo}/issues/{entry['number']}/comments", token, {"body": message})
    elif entry["kind"] == "discussion_comment" or kept:
        graphql(call, "mutation($id:ID!,$body:String!){addDiscussionComment(input:{discussionId:$id,body:$body})"
                      "{clientMutationId}}", token, id=entry["node_id"] if kept else entry["parent_node_id"], body=message)
    else:  # the thread is gone: a closed notice reaches the author through the mention
        notice = call("POST", f"/repos/{repo}/issues", token,
                      {"title": "Submission removed automatically", "body": message})
        call("PATCH", f"/repos/{repo}/issues/{notice['number']}", token, {"state": "closed"})


def label_discussion(call, token, repo, node_id):
    owner, name = repo.split("/")
    query = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){label(name:\"%s\"){id}}}" % LABEL
    found = graphql(call, query, token, owner=owner, name=name)["data"]["repository"]["label"]
    if not found:
        found = {"id": call("POST", f"/repos/{repo}/labels", token, {"name": LABEL, "color": "d93f0b"})["node_id"]}
    graphql(call, "mutation($id:ID!,$label:ID!){addLabelsToLabelable(input:{labelableId:$id,labelIds:[$label]})"
                  "{clientMutationId}}", token, id=node_id, label=found["id"])


def label(call, env, repo, entry):
    if entry["kind"] == "commit_comment":  # there is no thread to label
        return True
    try:
        if entry["kind"].startswith("discussion"):  # no REST labels; a comment is labelled on its thread
            node_id = entry["node_id"] if entry["kind"] == "discussion" else entry["parent_node_id"]
            label_discussion(call, env.get("PUBLIC_GUARD_TOKEN", ""), repo, node_id)
            return True
        call("POST", f"/repos/{repo}/issues/{entry['number']}/labels",
             env.get("GITHUB_TOKEN", ""), {"labels": [LABEL]})
    except Exception as error:
        print(f"::error::labelling failed ({describe(error)})")
        return False
    return True


def judge(entry, hits, env, ask):
    """(answers or None, whether asking failed). A certain secret is removed by the rule alone;
    possible secrets are masked before the text leaves for Jev."""
    key = env.get("TYPESAFE_API_KEY", "")
    if any(category == "secret" for category, _, _ in hits):
        return None, False
    if not key:
        print("::warning::TYPESAFE_API_KEY is not available; only the rules apply")
        return None, False
    title, body = entry["title"], entry["body"]
    for category, _, fragment in hits:
        if category == "possible-secret":
            title, body = title.replace(fragment, "[redacted]"), body.replace(fragment, "[redacted]")
    try:
        return ask(title, body, key), False
    except Exception as error:
        print(f"::warning::Jev did not judge the whole text ({describe(error)}); it goes to review")
        return None, True


def since():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - WINDOW))


def busy(call, env):
    """Whether this run's author started more runs in the last hour than allowed. Unknown counts as no."""
    actor = env.get("GITHUB_ACTOR", "")
    if not actor or actor in TRUSTED:
        return False
    query = urllib.parse.urlencode({"actor": actor, "created": ">=" + since(), "per_page": 1})
    try:
        found = call("GET", f"/repos/{env['GITHUB_REPOSITORY']}/actions/workflows/public-text-guard.yml/runs?{query}",
                     env.get("GITHUB_TOKEN", ""))
        return found["total_count"] > RUNS_PER_HOUR
    except Exception as error:
        print(f"::warning::could not count the author's runs ({describe(error)})")
        return False


def own_address(hit, author):
    """An e-mail address that carries the author's own login."""
    local, _, domain = hit[2].lower().partition("@")
    return hit[1] == "email" and author.lower() in [local, *domain.split(".")[:-1]]


def moderate(name, event, env, call=api, ask=jev.ask):
    """Return the process exit code."""
    return handle_entry(entry_of(name, event), env, call, ask, lambda: busy(call, env))


def handle_entry(entry, env, call, ask, limited, once=False):
    if entry["author"] in TRUSTED or entry["body"] == PLACEHOLDER and entry["title"] in ("", REDACTED_TITLE):
        return 0
    entry["title"] = entry["title"][:1000]
    text = (entry["title"] + "\n" + entry["body"])[:TEXT_LIMIT]
    hits = [hit for hit in scan(text) if not own_address(hit, entry["author"])]
    repo, token = env["GITHUB_REPOSITORY"], env.get("PUBLIC_GUARD_TOKEN", "")
    if not any(category == "secret" for category, _, _ in hits) and limited():
        print("::warning::the author is over the hourly limit; only the rules apply")
        if any(category == "possible-secret" for category, _, _ in hits):
            return 0 if label(call, env, repo, entry) else 1
        return 0
    answers, failed = judge({**entry, "body": entry["body"][:TEXT_LIMIT]}, hits, env, ask)
    action = jev.decide(hits, answers, failed)
    if action == "keep":
        return 0
    # A private pattern as the only reason must look from outside like no hit at all.
    quiet = action == "review" and jev.decide(
        [hit for hit in hits if not hit[1].startswith("private-")], answers, failed) == "keep"
    verdict = f"action: {action}\n" + (report(hits) if hits else "no rule hits")
    verdict += "\n" + ("jev: " + ", ".join(f"{k}={v:.2f}" for k, v in answers.items()) if answers
                       else "jev: failed" if failed else "jev: not asked")
    try:
        if not token:
            raise RuntimeError("PUBLIC_GUARD_TOKEN is not available")
        save(call, token, repo, entry, verdict, once)
    except Exception as error:
        if quiet:
            return 0
        print(f"::error::{entry['kind']} flagged but the private copy failed ({describe(error)}); nothing removed")
        label(call, env, repo, entry)
        return 1
    if quiet:
        return 0
    if action == "review":
        print(f"{entry['kind']} saved privately for review")
        return 0 if label(call, env, repo, entry) else 1
    try:
        kept = remove(call, token, repo, entry)
        notify(call, token, repo, entry, kept)
    except Exception as error:
        print(f"::error::{entry['kind']} saved privately, removal or reply failed ({describe(error)})")
        return 1
    if kept:
        return 0 if label(call, env, repo, entry) else 1
    print(f"{entry['kind']} flagged, saved privately and removed")
    return 0


def pages(call, path, token):
    page = 1
    while True:
        found = call("GET", f"{path}per_page=100&page={page}", token)
        yield from found
        if len(found) < 100:
            return
        page += 1


def recent(call, repo, token, start):
    """Reviews, review comments and commit comments changed since `start`."""
    def entry(kind, item, login, url, body, **extra):
        return {"kind": kind, "author": login, "url": url, "title": "", "body": body or "",
                "node_id": item.get("node_id") or item["id"], **extra}

    for kind, path in (("review_comment", f"/repos/{repo}/pulls/comments?since={start}&"),
                       ("commit_comment", f"/repos/{repo}/comments?")):  # this list has no `since`
        for item in pages(call, path, token):
            if item["updated_at"] >= start:
                number = int(item["pull_request_url"].rsplit("/", 1)[1]) if kind == "review_comment" else None
                yield entry(kind, item, (item.get("user") or {}).get("login", "ghost"), item["html_url"],
                            item["body"], id=item["id"], number=number, commit=item.get("commit_id"))
    owner, name = repo.split("/")
    query = ("query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(first:50,"
             "orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number reviews(last:50){nodes{fullDatabaseId id "
             "body url updatedAt author{__typename login}}}}}}}")
    found = graphql(call, query, token, owner=owner, name=name)
    for pull in found["data"]["repository"]["pullRequests"]["nodes"]:
        for item in pull["reviews"]["nodes"]:
            if item["updatedAt"] >= start:
                author = item["author"] or {"login": "ghost", "__typename": "User"}
                login = author["login"] + ("[bot]" if author["__typename"] == "Bot" else "")
                yield entry("review", item, login, item["url"], item["body"],
                            id=item["fullDatabaseId"], number=pull["number"])


def sweep(env, call=api, ask=jev.ask):
    """Moderate the entries no event can bring here with the secrets."""
    code, seen = 0, {}
    try:
        for entry in recent(call, env["GITHUB_REPOSITORY"], env.get("GITHUB_TOKEN", ""), since()):
            if not entry["body"]:
                continue
            count = seen[entry["author"]] = seen.get(entry["author"], 0) + 1
            code = max(code, handle_entry(entry, env, call, ask, lambda: count > RUNS_PER_HOUR, once=True))
    except Exception as error:
        print(f"::error::the sweep stopped ({describe(error)})")
        return 1
    return code


def describe(error):
    if isinstance(error, urllib.error.HTTPError):
        return f"HTTP {error.code}"
    return str(error) if isinstance(error, RuntimeError) else type(error).__name__


if __name__ == "__main__":
    if sys.argv[1:] == ["sweep"]:
        sys.exit(sweep(os.environ))
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as handle:
        sys.exit(moderate(os.environ["GITHUB_EVENT_NAME"], json.load(handle), os.environ))
