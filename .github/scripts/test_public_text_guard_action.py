"""python3 -m unittest discover -s .github/scripts -p 'test_public_text_guard*.py'"""
import contextlib
import io
import json
import os
import re
import subprocess
import tempfile
import time
import unittest
import urllib.error
from unittest import mock
from pathlib import Path

import public_text_guard_jev as jev
import public_text_guard_action as action
from public_text_guard import scan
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
        for kwargs in ({"ask": answers(0.5)}, {"ask": answers(0.0, 0.9)}):
            fake = Fake()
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


MOD = "/repos/jurczykpawel/sellf-moderation/issues"
RUNS = "/actions/workflows/public-text-guard.yml/runs?actor=stranger&created=%3E%3D"
BUSY = {**ENV, "GITHUB_ACTOR": "stranger"}


class Counted(Fake):
    def __init__(self, runs, **kwargs):
        super().__init__(**kwargs)
        self.runs = runs

    def __call__(self, method, path, token, payload=None):
        result = super().__call__(method, path, token, payload)
        return {"total_count": self.runs} if RUNS in path else result


def written(fake):
    return [c for c in fake.calls if not c.startswith("GET") and c != "POST /graphql repository"]


def private_word(fake, env=ENV, ask=answers(0.0), body="Hello secretbox", kind="issue"):
    with mock.patch.dict(os.environ, {"PUBLIC_GUARD_PRIVATE_PATTERNS": "secretbox"}):
        return run(kind, fake, env, ask, body=body)


class PublicText(unittest.TestCase):
    def test_a_redacted_pull_request_is_labelled_for_manual_history_cleanup(self):
        fake = Fake()
        code, log = run("pr", fake, body="key " + STRIPE)
        self.assertEqual(code, 0)
        self.assertIn(LABEL, fake.calls)
        self.assertIn("clear its edit history by hand", log)

    def test_a_private_pattern_hit_alone_looks_like_no_hit(self):
        clean = run("issue", Fake(), ask=answers(0.0), body="Hello there")
        for env, ask in ((ENV, answers(0.0)), ({**ENV, "TYPESAFE_API_KEY": ""}, self.fail)):
            fake = Fake()
            code, log = private_word(fake, env, ask)
            self.assertEqual(code, clean[0])
            self.assertEqual(log, run("issue", Fake(), env, ask, body="Hello there")[1])
            self.assertEqual(written(fake), [SAVE])
        for fake, env in ((Fake(fail=["sellf-moderation"]), ENV), (Fake(), {**ENV, "PUBLIC_GUARD_TOKEN": ""})):
            self.assertEqual(private_word(fake, env), clean)
            self.assertNotIn(LABEL, fake.calls)

    def test_another_reason_for_review_keeps_the_label(self):
        fake = Fake()
        private_word(fake, ask=answers(0.5))
        self.assertIn(LABEL, fake.calls)

    def test_over_twenty_runs_an_hour_only_the_rules_apply(self):
        jwt = "my jwt eyJ" + "hbGciOiJIUzI1NiJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIn0.abcdefghij1234567890"
        for body, expected in ((DIRTY, []), (jwt, [LABEL])):
            fake = Counted(21)
            self.assertEqual(run("issue", fake, BUSY, self.fail, body=body)[0], 0)
            self.assertEqual(written(fake), expected)
        secret = Counted(21)
        run("comment", secret, BUSY, self.fail, body=STRIPE)
        self.assertEqual(removals(secret), ["DELETE /repos/o/r/issues/comments/99"])
        quiet = Counted(21)
        private_word(quiet, BUSY, self.fail)
        self.assertEqual(written(quiet), [])

    def test_twenty_runs_or_an_unknown_count_change_nothing(self):
        for fake in (Counted(20), Counted(99, fail=["/runs?"])):
            self.assertEqual(run("comment", fake, BUSY)[0], 0)
            self.assertIn(SAVE, fake.calls)
            self.assertTrue(removals(fake))

    def test_every_part_of_the_private_copy_is_literal(self):
        fake = Fake()
        body = "`x` [a](http://x) " + "~" * 12 + "\n" + "@someone <!-- -->\n" * 8000
        data = event("issue", body)
        data["issue"]["title"] = "t` ![i](http://x) " + "~" * 7
        with contextlib.redirect_stdout(io.StringIO()):
            moderate("issues", data, ENV, fake, answers(0.5))
        parts = [p["body"] for c, p in zip(fake.calls, fake.payloads) if c.startswith("POST " + MOD)]
        self.assertGreater(len(parts), 1)
        for part in parts:
            self.assertLess(len(part), 65536)
            outside, fence = [], None
            for line in part.split("\n"):
                if fence:
                    fence = None if line == fence else fence
                elif line in ("~~~~~", "```"):
                    fence = line
                else:
                    outside.append(line)
            self.assertIsNone(fence)
            for marker in ("@someone", "http://x", "<!--"):
                self.assertNotIn(marker, "\n".join(outside))

    def test_three_different_addresses_go_to_review(self):
        for body, labelled in (
            ("buyers a@firma.pl b@firma.pl 83.12.4.9", True),
            ("log " + " ".join(f"buyer{n}@firma.pl" for n in range(5)), True),
            ("napisz do mnie na a@b.pl", False),
            ("a@firma.pl a@firma.pl A@firma.pl b@firma.pl", False),
            ("stranger@firma.pl a@firma.pl b@firma.pl", False),
        ):
            with self.subTest(body=body):
                fake = Fake()
                run("issue", fake, ask=answers(0.0), body=body)
                self.assertEqual(LABEL in fake.calls, labelled)
                self.assertEqual(SAVE in fake.calls, labelled)

    def test_the_bug_template_promises_removal_of_keys_and_review_of_passwords(self):
        text = " ".join((Path(__file__).parents[1] / "ISSUE_TEMPLATE/bug_report.yml").read_text().split())
        self.assertIn("API keys are removed automatically; possible passwords are flagged for review.", text)
        self.assertIn("remove it before you submit", text)


class Sweeping(unittest.TestCase):
    NOW = "2999-01-01T00:00:00Z"

    def sweep(self, review_comments=(), commit_comments=(), reviews=(), ask=answers(), **kwargs):
        class Listing(Fake):
            def __call__(inner, method, path, token, payload=None):
                result = super().__call__(method, path, token, payload)
                if method == "GET" and path.startswith("/repos/o/r/pulls/comments?"):
                    return list(review_comments)
                if method == "GET" and path.startswith("/repos/o/r/comments?"):
                    return list(commit_comments)
                if path == "/graphql" and "pullRequests(" in payload["query"]:
                    return {"data": {"repository": {"pullRequests": {"nodes": [
                        {"number": 7, "reviews": {"nodes": list(reviews)}}]}}}}
                return result

        fake = Listing(**kwargs)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = action.sweep(ENV, fake, ask)
        return fake, code, out.getvalue()

    def rest(self, body=DIRTY, author="stranger", updated=NOW, number=99):
        return {"id": number, "node_id": "N9", "body": body, "html_url": f"https://github.com/o/r/c{number}",
                "user": {"login": author}, "updated_at": updated, "commit_id": "abc",
                "pull_request_url": "https://api.github.com/repos/o/r/pulls/7"}

    def review(self, body=DIRTY, author="stranger", updated=NOW, kind="User"):
        return {"fullDatabaseId": "55", "id": "R1", "body": body, "url": "https://github.com/o/r/r55",
                "updatedAt": updated, "author": {"login": author, "__typename": kind}}

    def test_a_review_body_is_replaced_and_labelled(self):
        fake, code, log = self.sweep(reviews=[self.review()])
        self.assertEqual(code, 0)
        put = "PUT /repos/o/r/pulls/7/reviews/55"
        self.assertLess(fake.calls.index(SAVE), fake.calls.index(put))
        self.assertEqual(fake.payloads[fake.calls.index(put)], {"body": PLACEHOLDER})
        self.assertIn(LABEL, fake.calls)
        self.assertNotIn("bypass", log)

    def test_commit_and_review_comments_are_deleted(self):
        fake, code, _ = self.sweep(review_comments=[self.rest()], commit_comments=[self.rest(number=5)])
        self.assertEqual(code, 0)
        self.assertEqual(removals(fake),
                         ["DELETE /repos/o/r/pulls/comments/99", "DELETE /repos/o/r/comments/5"])
        self.assertIn("POST /repos/o/r/commits/abc/comments", fake.calls)

    def test_a_doubtful_commit_comment_is_copied_once_without_a_label(self):
        fake, code, _ = self.sweep(commit_comments=[self.rest()], ask=answers(0.5))
        self.assertEqual(code, 0)
        self.assertEqual(written(fake), [SAVE])
        body = fake.payloads[fake.calls.index(SAVE)]["body"]
        again, _, _ = self.sweep(commit_comments=[self.rest()], ask=answers(0.5),
                                 copies=[{"number": 5, "body": body}])
        self.assertEqual(written(again), [])

    def test_old_redacted_trusted_and_empty_entries_are_skipped(self):
        old = "2000-01-01T00:00:00Z"
        fake, code, _ = self.sweep(
            reviews=[self.review(updated=old), self.review(PLACEHOLDER), self.review(""),
                     self.review(author="dependabot", kind="Bot")],
            commit_comments=[self.rest(updated=old), self.rest(author="jurczykpawel")], ask=self.fail)
        self.assertEqual((code, written(fake)), (0, []))

    def test_one_author_does_not_use_up_jev(self):
        seen = []

        def ask(*args):
            seen.append(args)
            return {"vulnerability": 0.0, "owner_data": 0.0}

        self.sweep(commit_comments=[self.rest("hi", number=n) for n in range(25)], ask=ask)
        self.assertEqual(len(seen), 20)


class TrackedSecrets(unittest.TestCase):
    def scan_tree(self, files):
        script = Path(__file__).with_name("scan_tracked_secrets.py")
        with tempfile.TemporaryDirectory() as root:
            for name, text in files.items():
                path = Path(root, name)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            subprocess.run(["git", "add", "-A"], cwd=root, check=True)
            return subprocess.run(["python3", str(script)], cwd=root, capture_output=True, text=True)

    def test_a_key_in_a_tracked_file_stops_with_its_name_and_no_value(self):
        key = "sf_" + "live_" + "a1B2c3D4" * 4
        result = self.scan_tree({"src/x.ts": f"const k = '{key}';"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("src/x.ts: sellf-api-key", result.stdout)
        self.assertNotIn("a1B2", result.stdout)

    def test_placeholders_local_defaults_and_listed_files_pass(self):
        result = self.scan_tree({
            "docs/a.md": "sf_live_... and sb_secret_... and dev@firma.pl",
            "a.ts": "sb_" + "secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz",
            "admin-panel/tests/api/auth.test.ts": "sf_" + "live_" + "0" * 64})
        self.assertEqual((result.returncode, result.stdout), (0, ""))

    def test_the_scanner_knows_sellf_and_supabase_keys(self):
        for key in ("sf_" + "test_" + "0f" * 32, "sb_" + "secret_" + "a1B2c3D4e5F6g7H8i9J0k1_L2m3N4o5"):
            self.assertIn("secret", [category for category, _, _ in scan("k " + key)])


class AsAProcess(unittest.TestCase):
    """The workflows run the file, not the module. No keys or tokens, and no route to the network."""

    def process(self, *args, **env):
        script = Path(__file__).with_name("public_text_guard_action.py")
        offline = {"PATH": os.environ["PATH"], "GITHUB_REPOSITORY": "o/r", "HTTPS_PROXY": "http://127.0.0.1:1",
                   "PYTHONDONTWRITEBYTECODE": "1", **env}
        return subprocess.run(["python3", str(script), *args], env=offline, capture_output=True, text=True)

    def test_every_event_of_the_workflow_runs(self):
        workflow = (Path(__file__).parents[1] / "workflows/public-text-guard.yml").read_text()
        names = re.findall(r"^  (\w+):\n    types:", workflow, re.M)
        self.assertEqual(sorted(names), sorted(NAMES.values()))
        for kind, name in NAMES.items():
            with self.subTest(event=name), tempfile.TemporaryDirectory() as root:
                path = Path(root, "event.json")
                path.write_text(json.dumps(event(kind, body="hi")))
                result = self.process(GITHUB_EVENT_NAME=name, GITHUB_EVENT_PATH=str(path))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn("Traceback", result.stderr)

    def test_a_sweep_without_network_stops_with_a_message(self):
        result = self.process("sweep")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("the sweep stopped", result.stdout)
        self.assertNotIn("Traceback", result.stderr)


class Workflow(unittest.TestCase):
    def test_the_sweep_runs_the_same_script_on_a_schedule_with_the_same_secrets(self):
        flows = Path(__file__).parents[1] / "workflows"
        text = (flows / "public-text-guard-sweep.yml").read_text()
        self.assertIn('cron: "*/30 * * * *"', text)
        self.assertIn("run: python3 .github/scripts/public_text_guard_action.py sweep", text)
        for name in ("PUBLIC_GUARD_TOKEN", "PUBLIC_GUARD_PRIVATE_PATTERNS", "TYPESAFE_API_KEY"):
            self.assertIn(f"{name}: ${{{{ secrets.{name} }}}}", text)
        for action_ref in re.findall(r"uses: \S+@(\S+)", text):
            self.assertRegex(action_ref, r"^[0-9a-f]{40}$")
        self.assertIn("actions: read", (flows / "public-text-guard.yml").read_text())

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
