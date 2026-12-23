import http.client, json, os, subprocess, sys, tempfile, threading, time, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
TMP = tempfile.TemporaryDirectory(ignore_cleanup_errors=True) if sys.version_info >= (3, 10) else tempfile.TemporaryDirectory()
os.environ["KEYMAP_TOKEN"] = "token"
from keymap import demo  # noqa: E402

VALUES = demo.make(Path(TMP.name))  # sets KEYMAP_HOME before the modules below read it
from keymap import paths, report, scan, server, vault  # noqa: E402

PW = "correct horse battery"
assert Path(TMP.name) in paths.HOME.parents, "tests must never touch the real ~/.keymap"


class Parsing(unittest.TestCase):
    def test_env_values(self):
        for raw, want in (('abc', "abc"), ('"a b # c" # note', "a b # c"), ("abc # note", "abc"), ("a#b", "a#b"), ("'x'", "x"), ("", "")):
            self.assertEqual(scan.env_value(raw), want)

    def test_names(self):
        for n in ("OPENAI_API_KEY", "TWILIO_ACCOUNT_SID", "AWS_ACCESS_KEY_ID", "DATABASE_URL", "DB_PASSWORD"):
            self.assertTrue(report.is_secret(n), n)
        for n in ("OPENAI_MODEL", "PORT", "MAX_TOKENS", "SITE_URL"):
            self.assertFalse(report.is_secret(n), n)
        self.assertEqual(report.about("CONFIG_KEY")[0], "Other")  # not Instagram's "IG_"
        self.assertEqual(report.about("IG_TOKEN")[0], "Instagram/Meta")

    def test_leak_patterns(self):
        hits = lambda v: [k for k, rx in scan.LEAKS.items() if rx.search(v)]
        self.assertEqual(hits("sk-ant-" + "api03-" + "Q" * 60), ["Anthropic key"])
        self.assertEqual(hits("sk-" + "proj-" + "Q" * 60), ["OpenAI key"])

    def test_workspace_must_be_a_projects_folder(self):
        for bad in ("", str(Path.home()), "/", "/no/such/folder"):
            with self.assertRaises(RuntimeError):
                paths.check_workspace(bad)


class Vault(unittest.TestCase):
    def setUp(self):
        self.v = vault.Vault(Path(tempfile.mkdtemp(dir=TMP.name)) / "vault.json")
        self.v.setup(PW)

    def test_values_are_encrypted_and_overwrite_needs_the_password(self):
        self.v.set("shop/KEY", "plain-value")
        text = self.v.path.read_text()
        self.assertNotIn("plain-value", text)
        self.assertNotIn("shop", text)
        with self.assertRaises(vault.VaultError):
            self.v.set("shop/KEY", "other")
        with self.assertRaises(vault.VaultError):
            self.v.delete("shop/KEY", "wrong password")
        self.v.set("shop/KEY", "other", PW)
        self.assertEqual(self.v.get("shop/KEY"), "other")
        if os.name == "posix":
            self.assertEqual(self.v.path.stat().st_mode & 0o777, 0o600)

    def test_recovery_code(self):
        self.v.set("a/KEY", "value")
        old = self.v.new_recovery_code(PW)
        code = self.v.new_recovery_code(PW)
        self.assertNotIn(code.replace("-", ""), self.v.path.read_text())
        for bad in (old, "", "AAAA-BBBB"):
            with self.assertRaises(vault.VaultError):
                self.v.recover(bad, "a new password")
        self.v.recover(code.lower().replace("-", " "), "a new password")
        self.assertEqual(self.v.get("a/KEY"), "value")
        with self.assertRaises(vault.VaultError):
            self.v.unlock(PW)

    def test_wrong_guesses_must_wait(self):
        for _ in range(vault.FREE_TRIES):
            with self.assertRaises(vault.VaultError):
                self.v.unlock("wrong password")
        with self.assertRaisesRegex(vault.VaultError, "Wait"):
            self.v.unlock(PW)


class App(unittest.TestCase):
    """Runs the real server and a real scan on the demo projects."""

    @classmethod
    def setUpClass(cls):
        evil = Path(TMP.name) / "projects" / "x');alert(1)"
        evil.mkdir()
        (evil / ".env").write_text("EVIL_API_KEY=somevalue\n")
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.H)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.session = ""
        cls.session = cls.call("/api/setup", {"password": PW})[1]["session"]
        cls.call("/api/scan", {})
        for _ in range(300):
            s = cls.call("/api/scan")[1]
            if not s["running"]:
                break
            time.sleep(0.2)
        cls.scan = s
        cls.inv = cls.call("/api/inventory")[1]

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    @classmethod
    def call(cls, path, body=None, **headers):
        c = http.client.HTTPConnection("127.0.0.1", cls.srv.server_address[1], timeout=60)
        h = {"X-KeyMap-Token": "token", "X-KeyMap-Session": cls.session, **{k.replace("_", "-"): v for k, v in headers.items()}}
        c.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body), h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, json.loads(data) if r.getheader("Content-Type") == "application/json" else data

    def test_scan_finds_keys_and_the_leak(self):
        self.assertIsNone(self.scan["error"])
        keys = {r["account"]: r for r in self.inv["rows"] if r["where"]}
        self.assertEqual(len(keys["shop/STRIPE_SECRET_KEY"]["where"]), 3)
        self.assertEqual(keys["ai-chatbot/OPENAI_API_KEY"]["fingerprint"], keys["phone-agent/OPENAI_API_KEY"]["fingerprint"])
        leaks = {(h["repo"], h["type"], h["visibility"]) for h in self.inv["leaks"]}
        self.assertEqual(leaks, {("old-hackathon", "OpenAI key", "public"), ("old-hackathon", "env file committed", "public")})
        self.assertTrue(any(r["name"] == "STRIPE_WEBHOOK_SECRET" and not r["where"] for r in self.inv["rows"]))

    def test_scan_never_saves_or_sends_a_value(self):
        files = [f for f in paths.HOME.rglob("*") if f.is_file()]
        self.assertGreater(len(files), 6)
        blob = "\n".join(f.read_text(errors="ignore") for f in files) + json.dumps(self.inv) + json.dumps(self.scan)
        for v in VALUES:
            self.assertNotIn(v, blob)

    def test_import_copy_of_a_value(self):
        self.assertEqual(self.call("/api/vault/import", {"account": "ai-chatbot/OPENAI_API_KEY"})[1], {"ok": True})
        self.assertIn(self.call("/api/vault/reveal", {"account": "ai-chatbot/OPENAI_API_KEY"})[1]["value"], VALUES)

    def test_leak_can_be_marked_done(self):
        gone = next(h["id"] for h in self.inv["leaks"] if h["type"] == "env file committed")
        self.call("/api/leak_done", {"id": gone, "reason": "Turned off"})
        self.assertNotIn(gone, [h["id"] for h in self.call("/api/inventory")[1]["leaks"]])

    def test_lock_screen_shows_a_password_only_in_the_demo(self):
        self.assertIsNone(self.call("/api/state")[1]["demo"])
        server.DEMO_PASSWORD = demo.PASSWORD
        try:
            self.assertEqual(self.call("/api/state")[1]["demo"], demo.PASSWORD)
        finally:
            server.DEMO_PASSWORD = None

    def test_copy_works_for_a_key_that_is_only_in_a_env_file(self):
        copied, real = [], server.copy_to_clipboard
        server.copy_to_clipboard = copied.append
        try:
            status, reply = self.call("/api/vault/copy", {"account": "phone-agent/TWILIO_AUTH_TOKEN"})
            self.assertEqual(self.call("/api/vault/copy", {"account": "nope/NOTHING"})[0], 400)
        finally:
            server.copy_to_clipboard = real
        self.assertEqual(status, 200)
        self.assertEqual(len(copied), 1)
        self.assertIn(copied[0], VALUES)
        self.assertNotIn(copied[0], json.dumps(reply))

    def test_only_the_demo_can_be_left(self):
        self.assertEqual(self.call("/api/leave_demo", {})[0], 400)
        self.assertIsNone(server.switch_to_real)

    def test_strangers_are_refused(self):
        self.assertEqual(self.call("/")[0], 401)
        self.assertEqual(self.call("/api/state", X_KeyMap_Token="no")[0], 401)
        self.assertEqual(self.call("/api/inventory", X_KeyMap_Session="no")[0], 423)
        self.assertEqual(self.call("/api/vault/reveal", {"account": "a/B"}, X_KeyMap_Session="no")[0], 423)
        self.assertEqual(self.call("/?t=token", Host="evil.example")[0], 403)

    def test_page_has_no_inline_scripts(self):
        page = (ROOT / "keymap/index.html").read_text(encoding="utf-8") + (ROOT / "keymap/app.js").read_text(encoding="utf-8")
        self.assertNotRegex(page, r"\son[a-z]+=[\"']")
        self.assertIn("x');alert(1)/EVIL_API_KEY", [r["account"] for r in self.inv["rows"]])


if __name__ == "__main__":
    unittest.main()
