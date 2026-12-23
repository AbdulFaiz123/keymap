"""The local web app.

- Listens on 127.0.0.1 only and needs a random token (printed at start), so other
  devices and websites can't talk to it.
- Secret values live only in the vault file, encrypted with your master password.
  Nothing is shown until you unlock, it locks itself when idle, and changing or
  deleting a saved value asks for the master password again. Nothing is logged.
"""
import json, os, re, secrets, shutil, signal, subprocess, sys, threading, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import metadata
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import paths
from .report import build
from .scan import ENV_LINE, STEPS, env_value, snapshot
from .vault import IDLE_SECONDS, Locked, Vault

APP = Path(__file__).resolve().parent
VAULT = Vault(paths.VAULT)
TOKEN = os.environ.get("KEYMAP_TOKEN") or secrets.token_urlsafe(24)
STATIC = {"/app.js": "text/javascript; charset=utf-8", "/style.css": "text/css; charset=utf-8"}
ACCOUNT_RE = re.compile(r"[^/\x00-\x1f]{1,100}/[A-Za-z_][A-Za-z0-9_]{0,120}")
FORMATS = json.loads((APP / "formats.json").read_text(encoding="utf-8"))
DEMO_PASSWORD = None  # set only by `keymap demo`, so the lock screen can show it
switch_to_real = None  # the port to reopen on, once someone leaves the demo for their own projects
lock = threading.Lock()
scan_state = {"running": False, "error": None, "step": 0, "note": "", "skipped": {}, "result": None, "seconds": 0, "finished": None}


# ---------- clipboard ----------
def clipboard():
    """(copy command, paste command) for this computer."""
    for need, copy, paste in (
        ("pbcopy", ["pbcopy"], ["pbpaste"]),
        ("clip.exe", ["clip.exe"], ["powershell.exe", "-NoProfile", "-Command", "Get-Clipboard"]),
        ("wl-copy", ["wl-copy"], ["wl-paste", "-n"]),
        ("xclip", ["xclip", "-selection", "clipboard"], ["xclip", "-selection", "clipboard", "-o"]),
    ):
        if shutil.which(need) and (need != "wl-copy" or os.environ.get("WAYLAND_DISPLAY")):
            return copy, paste
    raise RuntimeError("No clipboard tool found. Install wl-clipboard or xclip, or use Show.")


def copy_to_clipboard(value, clear_after=30):
    copy, paste = clipboard()

    def put(text):
        subprocess.run(copy, input=text, text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)

    put(value)

    def clear():
        time.sleep(clear_after)
        now = subprocess.run(paste, capture_output=True, text=True, timeout=10).stdout
        if now.rstrip("\r\n") == value.rstrip("\r\n"):
            put("")

    threading.Thread(target=clear, daemon=True).start()


# ---------- data ----------
def read_env_value(rel_file, name):
    """Reads one variable from a scanned .env file (server side only, never sent to the browser)."""
    root = Path(paths.config()["workspace"]).resolve()
    path = Path(rel_file).expanduser() if rel_file.startswith("~/") else (root / rel_file).resolve()
    if not rel_file.startswith("~/") and root not in path.parents:
        raise RuntimeError("That file is outside your projects folder")
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = ENV_LINE.match(line)
        if m and m.group(1) == name:
            return env_value(m.group(2))
    raise RuntimeError("That variable is no longer in the file")


def local_value(account):
    """The value of a scanned key, straight from its .env file."""
    row = next((r for r in paths.read(paths.DATA / "inventory.json", []) if f"{r['project']}/{r['name']}" == account), None)
    if not row or not row.get("local_file"):
        raise RuntimeError("No local .env file for this key")
    return read_env_value(row["local_file"], row["name"])


def open_command():
    """What to type to open Key Map again. uvx runs it from a cache, so there is no `keymap` command afterwards."""
    cached = any(p.startswith(("archive-v", "environments-v")) for p in Path(sys.prefix).parts)
    if not cached:
        return "keymap"
    try:
        from_git = "vcs_info" in (metadata.distribution("keymap-local").read_text("direct_url.json") or "")
    except metadata.PackageNotFoundError:
        from_git = True
    return "uvx --from git+https://github.com/AbdulFaiz123/keymap keymap" if from_git else "uvx keymap-local"


def inventory():
    data = lambda n, d: paths.read(paths.DATA / n, d)
    notes, saved, cfg = paths.read(paths.NOTES, {}), VAULT.names(), paths.config()
    rows = data("inventory.json", [])
    for r in rows:
        r["account"] = f"{r['project']}/{r['name']}"
        r["in_vault"] = r["account"] in saved
    seen = {g["name"]: g["visibility"].lower() for g in data("github.json", [])}
    fixed = notes.get("fixed_leaks", {})
    leaks = [{**h, "visibility": seen.get(h["repo"], "")} for h in data("history.json", []) + data("history_remote.json", []) if h["id"] not in fixed]
    return {
        "rows": rows, "leaks": sorted(leaks, key=lambda h: h["visibility"] != "public"),
        "provider_monthly": notes.get("provider_monthly", {}),
        "last_scan": data("last_scan.json", {}).get("at"), "scan": scan_status(),
        "idle_seconds": IDLE_SECONDS, "formats": FORMATS, "recovery": VAULT.has_recovery(),
        "config": {k: cfg[k] for k in ("workspace", "github", "vercel", "currency")},
        "tools": {t: bool(shutil.which(t)) for t in ("git", "gh", "vercel")}, "home": paths.short(paths.HOME), "demo": bool(DEMO_PASSWORD), "command": open_command(),
        "suggest": paths.suggest_workspace(),
    }


def format_warning(name, value):
    rule = next((f for f in FORMATS if re.fullmatch(f["name"], name)), None)
    if not rule or not rule["re"] or re.fullmatch(rule["re"], value.strip()):
        return None
    return f"The value in the file doesn't look like the usual {rule['label']}. Expected start: {rule['start']}"


def run_scan():
    start = time.time()
    scan_state.update(running=True, error=None, step=0, note="", skipped={}, result=None, started=start, seconds=0)
    try:
        before, tail = snapshot(), []
        p = subprocess.Popen([sys.executable, "-m", "keymap", "scan"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                             env={**os.environ, "PYTHONPATH": str(APP.parent), "PYTHONIOENCODING": "utf-8", "PYTHONSAFEPATH": "1"}, cwd=str(paths.HOME))
        killer = threading.Timer(3600, p.kill)
        killer.start()
        for line in p.stdout:
            line = line.strip()
            if line.startswith("@@STEP "):
                scan_state.update(step=int(line[7:]), note="")
            elif line.startswith("@@NOTE "):
                scan_state["note"] = line[7:][:80]
            elif line.startswith("@@SKIP "):
                scan_state["skipped"][scan_state["step"]] = line[7:]
            elif line:
                tail = (tail + [line])[-3:]
        code = p.wait()
        p.stdout.close()
        killer.cancel()
        if code != 0:
            scan_state["error"] = (tail[-1] if tail else "The scan stopped early")[:300]
        else:
            after = snapshot()
            scan_state["result"] = {"keys": len(after["keys"]), "projects": len({k.split("/")[0] for k in after["keys"]}),
                "repos": after["repos"], "vercel": after["vercel"], "new": sorted(after["keys"] - before["keys"]),
                "gone": sorted(before["keys"] - after["keys"]), "new_leaks": len(after["leaks"] - before["leaks"])}
    except Exception as e:
        scan_state["error"] = str(e)
    finally:
        scan_state.update(running=False, finished=time.time(), seconds=round(time.time() - start))


def scan_status():
    s = dict(scan_state)
    if s["running"]:
        s["seconds"] = round(time.time() - s["started"])
    s["steps"] = [{"title": t, "what": w} for t, w in STEPS]
    return s


class H(BaseHTTPRequestHandler):
    server_version = "KeyMap"

    def log_message(self, *a):
        pass  # no request logging, so nothing sensitive ends up in a log

    def _host_ok(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("127.0.0.1", "localhost")

    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        # No inline scripts: a project folder with a hostile name can't run code in this page.
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "bad host"})
        u = urlparse(self.path)
        if u.path in STATIC:
            return self._send(200, (APP / u.path[1:]).read_bytes(), STATIC[u.path])
        if u.path == "/":
            # Page itself needs the token in the URL; it then sends it as a header on API calls.
            if parse_qs(u.query).get("t", [""])[0] != TOKEN:
                return self._send(401, b"<h1>Key Map</h1><p>Open the link printed in the terminal (it carries a session token).</p>", "text/html")
            return self._send(200, (APP / "index.html").read_bytes(), "text/html; charset=utf-8")
        if self.headers.get("X-KeyMap-Token") != TOKEN:
            return self._send(401, {"error": "token"})
        if u.path == "/api/state":
            return self._send(200, {"setup": VAULT.exists(), "recovery": VAULT.has_recovery(),
                                    "demo": DEMO_PASSWORD, "home": paths.short(paths.HOME)})
        if u.path in ("/api/inventory", "/api/scan"):
            try:
                with lock:
                    VAULT.require(self.headers.get("X-KeyMap-Session"), touch=False)
                    return self._send(200, inventory() if u.path == "/api/inventory" else scan_status())
            except Locked:
                return self._send(423, {"error": "Locked"})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if not self._host_ok() or self.headers.get("X-KeyMap-Token") != TOKEN:
            return self._send(401, {"error": "token"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(min(n, 200_000)) or b"{}")
        except Exception:
            return self._send(400, {"error": "bad json"})
        path = urlparse(self.path).path
        try:
            with lock:
                return self._route(path, body)
        except Locked:
            return self._send(423, {"error": "Locked"})
        except RuntimeError as e:
            return self._send(400, {"error": str(e)})

    def _account(self, body):
        acct = body.get("account", "")
        if not ACCOUNT_RE.fullmatch(acct):
            raise RuntimeError("bad account name")
        return acct

    def _route(self, path, body):
        if path == "/api/setup":
            return self._send(200, {"session": VAULT.setup(str(body.get("password", "")))})
        if path == "/api/unlock":
            return self._send(200, {"session": VAULT.unlock(str(body.get("password", "")))})
        if path == "/api/recover":
            return self._send(200, {"session": VAULT.recover(str(body.get("code", "")), str(body.get("new", "")))})
        if path == "/api/leave_demo":
            global switch_to_real
            if not DEMO_PASSWORD:
                raise RuntimeError("This is not the demo")
            if scan_state["running"]:
                raise RuntimeError("Wait for the scan to finish, then try again")
            switch_to_real = self.server.server_address[1]
            self._send(200, {"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        # Everything below works only while unlocked.
        VAULT.require(self.headers.get("X-KeyMap-Session"))
        if path == "/api/ping":
            return self._send(200, {"ok": True})
        if path == "/api/lock":
            VAULT.lock()
            return self._send(200, {"ok": True})
        if path == "/api/recovery":
            return self._send(200, {"code": VAULT.new_recovery_code(body.get("password"))})
        if path == "/api/password":
            return self._send(200, {"session": VAULT.change_password(body.get("password"), str(body.get("new", "")))})
        if path == "/api/config":
            cfg = {**paths.read(paths.CONFIG, {}), "workspace": paths.check_workspace(body.get("workspace", "")), "github": bool(body.get("github")),
                   "vercel": bool(body.get("vercel")), "currency": str(body.get("currency") or "$")[:4]}
            paths.write(paths.CONFIG, cfg)
            return self._send(200, {"ok": True})
        if path == "/api/leak_done":
            notes = paths.read(paths.NOTES, {})
            notes.setdefault("fixed_leaks", {})[str(body.get("id", ""))[:300]] = f"{str(body.get('reason', ''))[:40]}, {time.strftime('%Y-%m-%d')}"
            paths.write(paths.NOTES, notes)
            build()
            return self._send(200, {"ok": True})
        if path == "/api/notes":
            acct = self._account(body)
            notes = paths.read(paths.NOTES, {})
            entry = notes.setdefault("keys", {}).setdefault(acct, {})
            for f in ("why", "cost", "rotate_by", "still_used"):
                if f in body:
                    entry[f] = body[f]
            paths.write(paths.NOTES, notes)
            build()
            return self._send(200, {"ok": True})
        if path == "/api/provider_cost":
            notes = paths.read(paths.NOTES, {})
            notes.setdefault("provider_monthly", {})[str(body.get("provider", ""))[:60]] = float(body.get("monthly") or 0)
            paths.write(paths.NOTES, notes)
            return self._send(200, {"ok": True})
        if path == "/api/manual":
            proj, name = str(body.get("project", "")).strip(), str(body.get("name", "")).strip()
            acct = f"{proj}/{name}"
            if not ACCOUNT_RE.fullmatch(acct):
                raise RuntimeError("A project name can't contain /, and a key name can only have letters, numbers and _")
            if body.get("value"):
                VAULT.set(acct, body["value"])  # refuses to overwrite an existing value
            notes = paths.read(paths.NOTES, {})
            notes["manual"] = [m for m in notes.get("manual", []) if (m["project"], m["name"]) != (proj, name)]
            notes.setdefault("manual", []).append({"project": proj, "name": name, "provider": body.get("provider", "")})
            notes.setdefault("keys", {}).setdefault(acct, {}).update({k: body[k] for k in ("why", "cost", "rotate_by") if body.get(k)})
            paths.write(paths.NOTES, notes)
            build()
            return self._send(200, {"ok": True})
        if path == "/api/vault/set":
            acct = self._account(body)
            val = body.get("value", "")
            if not val:
                raise RuntimeError("Empty value")
            VAULT.set(acct, val, body.get("password"))
            return self._send(200, {"ok": True})
        if path == "/api/vault/import":
            # Copies the value from the scanned .env file straight into the vault. The value never reaches the browser.
            acct = self._account(body)
            value = local_value(acct)
            warning = format_warning(acct.split("/")[1], value)
            if warning and not body.get("force"):
                return self._send(200, {"warning": warning})
            VAULT.set(acct, value)
            return self._send(200, {"ok": True})
        if path == "/api/vault/copy":
            acct = self._account(body)
            copy_to_clipboard(VAULT.get(acct) if acct in VAULT.names() else local_value(acct))
            return self._send(200, {"ok": True, "msg": "Copied. Clipboard clears in 30 s."})
        if path == "/api/vault/reveal":
            return self._send(200, {"value": VAULT.get(self._account(body))})
        if path == "/api/vault/delete":
            VAULT.delete(self._account(body), body.get("password"))
            return self._send(200, {"ok": True})
        if path == "/api/scan":
            if not scan_state["running"]:
                scan_state["running"], scan_state["started"] = True, time.time()  # so the next status call already says so
                threading.Thread(target=run_scan, daemon=True).start()
            return self._send(200, {"ok": True})
        self._send(404, {"error": "not found"})


def serve(port=7777, open_browser=True):
    paths.prepare()
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # closing the terminal cleans up like Ctrl+C
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    except OSError:  # port in use
        srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    url = f"http://127.0.0.1:{srv.server_address[1]}/?t={TOKEN}"
    print(f"Key Map is running. Stop it with Ctrl+C.\n{url}", flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        srv.server_close()
