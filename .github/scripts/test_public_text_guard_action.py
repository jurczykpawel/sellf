"""python3 -m unittest discover -s .github/scripts -p 'test_public_text_guard*.py'"""
import contextlib
import io
import re
import unittest
from pathlib import Path

from public_text_guard_action import moderate

ENV = {"GITHUB_REPOSITORY": "o/r", "PUBLIC_GUARD_TOKEN": "pat", "GITHUB_TOKEN": "gt"}
DIRTY = "auth bypass in src/app/api/x/route.ts"
NAMES = {"issue": "issues", "pr": "pull_request_target", "comment": "issue_comment",
         "review_comment": "pull_request_review_comment", "discussion": "discussion",
         "discussion_comment": "discussion_comment"}


def event(kind, body=DIRTY, author="stranger"):
    def item(number):
        return {"id": number, "node_id": f"N{number}", "number": number, "title": "t", "body": body,
                "html_url": "https://github.com/o/r/x", "user": {"login": author}}
    parent = {"pr": "pull_request", "review_comment": "pull_request",
              "discussion": "discussion", "discussion_comment": "discussion"}.get(kind, "issue")
    data = {parent: item(7)}
    if kind.endswith("comment"):
        data["comment"] = item(99)
    return data


class Fake:
    def __init__(self, fail=(), private=True):
        self.calls, self.fail, self.private = [], fail, private

    def __call__(self, method, path, token, payload=None):
        line = f"{method} {path}"
        if path == "/graphql":
            line += " " + re.search(r"\{(\w+)\(", payload["query"]).group(1)
        self.calls.append(line)
        if any(part in line for part in self.fail):
            raise OSError("boom")
        return {"private": self.private, "number": 3}


def run(kind, fake, env=ENV, **kwargs):
    with contextlib.redirect_stdout(io.StringIO()) as out:
        code = moderate(NAMES[kind], event(kind, **kwargs), env, fake)
    return code, out.getvalue()


class Moderation(unittest.TestCase):
    def test_clean_and_trusted_entries_are_left_alone(self):
        for kwargs in ({"body": "Button is misaligned"}, {"author": "jurczykpawel"}, {"author": "dependabot[bot]"}):
            fake = Fake()
            self.assertEqual(run("comment", fake, **kwargs)[0], 0)
            self.assertEqual(fake.calls, [])

    def test_saves_before_removing_and_replies(self):
        expected = {
            "comment": ("DELETE /repos/o/r/issues/comments/99", "POST /repos/o/r/issues/7/comments"),
            "review_comment": ("DELETE /repos/o/r/pulls/comments/99", "POST /repos/o/r/issues/7/comments"),
            "issue": ("POST /graphql deleteIssue", "POST /repos/o/r/issues"),
            "pr": ("PATCH /repos/o/r/pulls/7", "POST /repos/o/r/issues/7/comments"),
            "discussion": ("POST /graphql deleteDiscussion", "POST /repos/o/r/issues"),
            "discussion_comment": ("POST /graphql deleteDiscussionComment", "POST /graphql addDiscussionComment"),
        }
        for kind, (removal, reply) in expected.items():
            with self.subTest(kind=kind):
                fake = Fake()
                code, log = run(kind, fake)
                self.assertEqual(code, 0)
                saved = fake.calls.index("POST /repos/jurczykpawel/sellf-moderation/issues")
                self.assertLess(saved, fake.calls.index(removal))
                self.assertIn(reply, fake.calls)
                self.assertNotIn("bypass", log)

    def test_nothing_is_removed_when_the_copy_cannot_be_saved(self):
        for fake, env in ((Fake(fail=["sellf-moderation/issues"]), ENV), (Fake(private=False), ENV),
                          (Fake(), {**ENV, "PUBLIC_GUARD_TOKEN": ""})):
            code, _ = run("issue", fake, env)
            self.assertEqual(code, 1)
            self.assertIn("POST /repos/o/r/issues/7/labels", fake.calls)
            self.assertFalse([c for c in fake.calls if "deleteIssue" in c or c.startswith(("DELETE", "PATCH"))])

    def test_failed_issue_delete_redacts(self):
        fake = Fake(fail=["deleteIssue"])
        self.assertEqual(run("issue", fake)[0], 1)
        self.assertIn("PATCH /repos/o/r/issues/7", fake.calls)


class Workflow(unittest.TestCase):
    def test_no_pull_request_code_and_no_interpolation_in_run(self):
        text = (Path(__file__).parents[1] / "workflows/public-text-guard.yml").read_text()
        self.assertIn("ref: ${{ github.event.repository.default_branch }}", text)
        self.assertNotIn("pull_request.head", text)
        for line in re.findall(r"^\s*(?:- )?run:.*$", text, re.M):
            self.assertNotIn("${{", line)
        for action in re.findall(r"uses: \S+@(\S+)", text):
            self.assertRegex(action, r"^[0-9a-f]{40}$")


if __name__ == "__main__":
    unittest.main()
