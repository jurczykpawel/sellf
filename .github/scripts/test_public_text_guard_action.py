"""python3 -m unittest discover -s .github/scripts -p 'test_public_text_guard*.py'"""
import contextlib
import io
import json
import os
import re
import time
import unittest
import urllib.error
from unittest import mock
from pathlib import Path

import public_text_guard_jev as jev
from public_text_guard_action import PLACEHOLDER, moderate

ENV = {"GITHUB_REPOSITORY": "o/r", "PUBLIC_GUARD_TOKEN": "pat", "GITHUB_TOKEN": "gt", "TYPESAFE_API_KEY": "k"}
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
    def __init__(self, fail=(), private=True, comments=(), copies=()):
        self.calls, self.fail, self.private = [], fail, private
        self.comments, self.copies, self.payloads = list(comments), list(copies), []

    def __call__(self, method, path, token, payload=None):
        line = f"{method} {path}"
        if path == "/graphql":
            found = re.search(r"\{(\w+)\(", payload["query"])
            line += " " + found.group(1)
        self.calls.append(line)
        self.payloads.append(payload)
        if any(part in line for part in self.fail):
            raise OSError("boom")
        if method == "GET" and "sellf-moderation/issues?" in path:
            return self.copies
        if method == "GET" and "/comments?" in path:
            return [{"user": {"login": login}} for login in self.comments]
        if path == "/graphql" and "node(id" in payload["query"]:
            nodes = [{"author": {"login": login}, "replies": {"totalCount": 0}} for login in self.comments]
            return {"data": {"node": {"comments": {"totalCount": len(nodes), "nodes": nodes}}}}
        if path == "/graphql" and "label(name" in payload["query"]:
            return {"data": {"repository": {"label": {"id": "L1"}}}}
        return {"private": self.private, "number": 3}


STRIPE = "sk_" + "live_" + "a1B2c3D4" * 3
SAVE = "POST /repos/jurczykpawel/sellf-moderation/issues"
LABEL = "POST /repos/o/r/issues/7/labels"


def answers(vulnerability=0.99, owner_data=0.0):
    return lambda title, body, key: {"vulnerability": vulnerability, "owner_data": owner_data}


def down(*args):
    raise urllib.error.URLError("down")


LOOKUP = "GET /repos/jurczykpawel/sellf-moderation/issues?state=all&per_page=100"


def removals(fake):
    return [c for c in fake.calls if "delete" in c or "updateDiscussion" in c or c.startswith(("DELETE", "PATCH"))]


def run(kind, fake, env=ENV, ask=answers(), **kwargs):
    with contextlib.redirect_stdout(io.StringIO()) as out:
        code = moderate(NAMES[kind], event(kind, **kwargs), env, fake, ask)
    return code, out.getvalue()


class Moderation(unittest.TestCase):
    def test_clean_and_trusted_entries_are_left_alone(self):
        for kwargs in ({"ask": answers(0.05)}, {"author": "jurczykpawel"}, {"author": "dependabot[bot]"}):
            fake = Fake()
            self.assertEqual(run("comment", fake, **kwargs)[0], 0)
            self.assertEqual(fake.calls, [])

    def test_doubtful_entries_are_copied_and_labelled_only(self):
        for kwargs in ({"ask": answers(0.5)}, {"ask": answers(0.0, 0.9)},
                       {"ask": answers(0.0), "body": "seen on secretbox"}):
            fake = Fake()
            with mock.patch.dict(os.environ, {"PUBLIC_GUARD_PRIVATE_PATTERNS": "secretbox"}):
                self.assertEqual(run("issue", fake, **kwargs)[0], 0)
            self.assertEqual(fake.calls, ["GET /repos/jurczykpawel/sellf-moderation", LOOKUP, SAVE, LABEL])

    def test_a_secret_is_removed_without_asking_jev(self):
        fake = Fake()
        self.assertEqual(run("comment", fake, ask=self.fail, body="key " + STRIPE)[0], 0)
        self.assertEqual(removals(fake), ["DELETE /repos/o/r/issues/comments/99"])

    def test_without_jev_nothing_but_a_secret_is_removed(self):
        for env, ask in ((ENV, down), ({**ENV, "TYPESAFE_API_KEY": ""}, self.fail)):
            fake = Fake()
            self.assertEqual(run("issue", fake, env, ask)[0], 0)  # weak dictionary hit
            self.assertIn(SAVE, fake.calls)
            self.assertIn(LABEL, fake.calls)
            self.assertFalse(removals(fake))
            clean = Fake()
            self.assertEqual(run("issue", clean, env, ask, body="Button is misaligned")[0], 0)
            self.assertEqual(LABEL in clean.calls, ask is down)
            self.assertFalse(removals(clean))
            secret = Fake()
            run("comment", secret, env, ask, body=STRIPE)
            self.assertTrue(removals(secret))

    def test_assignments_and_jwts_are_never_removed_by_the_rules(self):
        head, demo = "eyJ" + "hbGciOiJIUzI1NiJ9", "eyJ" + "pc3MiOiJzdXBhYmFzZS1kZW1vIn0."
        for body, expected in (
            ("Magic link fails, token: 2026-12-20T10:00:00Z expired immediately", "review"),
            ("secret: v2026.12.3 upgrade broke the page", "review"),
            ("https://shop.example.com/auth/confirm?token=pkce_8f3e2a91c0d4", "review"),
            (f"SUPABASE_ANON_KEY={head}.{demo}CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0", "keep"),
            (f"api_key={head}.{demo}EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU", "keep"),
            ("STRIPE_KEY=sk_" + "live_" + "x" * 24, "keep"),
            (f"my jwt {head}.{demo}abcdefghij1234567890", "review"),
        ):
            for ask in (answers(0.0), down):
                with self.subTest(body=body, ask=ask):
                    fake = Fake()
                    self.assertEqual(run("issue", fake, ask=ask, body=body)[0], 0)
                    self.assertFalse(removals(fake))
                    self.assertEqual(LABEL in fake.calls, expected == "review" or ask is down)

    def test_possible_secrets_are_masked_before_jev_which_can_still_remove(self):
        seen = []

        def ask(title, body, key):
            seen.append(body)
            return {"vulnerability": 0.99, "owner_data": 0.0}

        fake = Fake()
        run("comment", fake, ask=ask, body="IDOR, token: abc123def456")
        self.assertEqual(seen, ["IDOR, token: [redacted]"])
        self.assertTrue(removals(fake))

    def test_a_thread_with_other_peoples_comments_is_redacted_not_deleted(self):
        for kind, redaction in (("issue", "PATCH /repos/o/r/issues/7"),
                                ("discussion", "POST /graphql updateDiscussion")):
            for fake in (Fake(comments=["someone"]), Fake(fail=["/comments?", "node"], comments=[])):
                if kind == "discussion" and fake.fail:
                    continue
                with self.subTest(kind=kind, fail=fake.fail):
                    self.assertEqual(run(kind, fake, body="key " + STRIPE)[0], 0)
                    self.assertFalse([c for c in fake.calls if "delete" in c])
                    self.assertLess(fake.calls.index(SAVE), fake.calls.index(redaction))
                    labelled = LABEL if kind == "issue" else "POST /graphql addLabelsToLabelable"
                    self.assertIn(labelled, fake.calls)
        own = Fake(comments=["stranger"])
        run("issue", own, body=STRIPE)
        self.assertIn("POST /graphql deleteIssue", own.calls)

    def test_an_edit_of_a_copied_entry_adds_a_comment_to_the_copy(self):
        fake = Fake(copies=[{"number": 5, "body": "Author: `stranger`\nLink: https://github.com/o/r/x\n"}])
        self.assertEqual(run("issue", fake, ask=answers(0.5))[0], 0)
        self.assertNotIn(SAVE, fake.calls)
        self.assertIn(SAVE + "/5/comments", fake.calls)

    def test_the_redacted_placeholder_is_left_alone(self):
        fake = Fake()
        run("comment", fake, ask=self.fail, body=PLACEHOLDER)
        self.assertEqual(fake.calls, [])

    def test_long_cjk_text_cannot_switch_jev_off(self):
        def refuse(*args):
            raise urllib.error.HTTPError("u", 400, "too long", {}, None)

        fake = Fake()
        self.assertEqual(run("issue", fake, ask=refuse, body="漏" * 30000 + "任何人都可以读取订单")[0], 0)
        self.assertIn(SAVE, fake.calls)
        self.assertIn(LABEL, fake.calls)
        self.assertFalse(removals(fake))

    def test_huge_adversarial_entry_is_fast(self):
        start = time.monotonic()
        run("issue", Fake(), ask=answers(0.0), body="a-" * 100000)
        self.assertLess(time.monotonic() - start, 1)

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
                saved = fake.calls.index(SAVE)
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


class Judge(unittest.TestCase):
    def test_long_text_is_judged_in_byte_chunks_and_the_highest_answer_wins(self):
        seen = []

        def send(payload, key, timeout):
            seen.append(payload)
            body = payload["state"]["submission"]["body"]
            p = 0.9 if "EXPLOIT" in body else 0.1
            return {"answers": {"vulnerability": {"noul": p}, "owner_data": {"noul": 0.0}}}

        with mock.patch.dict(os.environ, {"PUBLIC_GUARD_PRIVATE_PATTERNS": "secretbox"}):
            self.assertEqual(jev.ask("t", "漏" * 30000 + "EXPLOIT", "k", send)["vulnerability"], 0.9)
        self.assertEqual(len(seen), 4)
        self.assertLessEqual(max(len(p["state"]["submission"]["body"].encode()) for p in seen), jev.CHUNK)
        self.assertNotIn("secretbox", json.dumps(seen))
        seen.clear()
        jev.ask("t", "", "k", send)
        self.assertEqual(len(seen), 1)

    def test_the_budget_ends_a_slow_jev(self):
        with mock.patch.object(jev, "BUDGET", 0), self.assertRaises(TimeoutError):
            jev.ask("t", "x", "k", self.fail)


class Workflow(unittest.TestCase):
    def test_no_pull_request_code_and_no_interpolation_in_run(self):
        text = (Path(__file__).parents[1] / "workflows/public-text-guard.yml").read_text()
        self.assertIn("TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}", text)
        self.assertIn("ref: ${{ github.event.repository.default_branch }}", text)
        self.assertNotIn("pull_request.head", text)
        for line in re.findall(r"^\s*(?:- )?run:.*$", text, re.M):
            self.assertNotIn("${{", line)
        for action in re.findall(r"uses: \S+@(\S+)", text):
            self.assertRegex(action, r"^[0-9a-f]{40}$")


if __name__ == "__main__":
    unittest.main()
