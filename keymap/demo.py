"""`keymap demo`: made-up projects with made-up keys in a temporary folder, deleted when you stop it.
The keys are random text made on the spot. They open nothing."""
import contextlib, io, os, random, shutil, string, subprocess, sys, tempfile
from pathlib import Path

PASSWORD = "demo-password"
R = random.Random(7)
AN = string.ascii_letters + string.digits


def fake(prefix, n, chars=AN):
    return prefix + "".join(R.choice(chars) for _ in range(n))


def make(base):
    """Fills base/projects and base/home. Returns the fake values."""
    work, home = base / "projects", base / "home"
    hexa = "0123456789abcdef"
    shared = fake("sk-proj-", 74) + "T3Blbk" + "FJ" + fake("", 74)
    leaked = fake("sk-proj-", 74) + "T3Blbk" + "FJ" + fake("", 74)
    files = {
        "ai-chatbot/.env": {"OPENAI_API_KEY": shared, "ELEVENLABS_API_KEY": fake("sk_", 48, hexa), "TELEGRAM_BOT_TOKEN": fake("7", 9, "123456789") + ":AA" + fake("", 33)},
        "ai-chatbot/bot.py": "import os\nkey = os.environ['OPENAI_API_KEY']\ntrace = os.getenv('LANGFUSE_SECRET_KEY')\n",
        "shop/.env": {"STRIPE_SECRET_KEY": "sk_" + "live_" + fake("", 32), "SUPABASE_SERVICE_ROLE_KEY": fake("sb_secret_", 30), "RESEND_API_KEY": "re_" + fake("", 8) + "_" + fake("", 24)},
        "shop/pay.js": "const stripe = Stripe(process.env.STRIPE_SECRET_KEY)\nconst hook = process.env.STRIPE_WEBHOOK_SECRET\n",
        "phone-agent/.env": {"TWILIO_ACCOUNT_SID": fake("AC", 32, hexa), "TWILIO_AUTH_TOKEN": fake("", 32, hexa), "OPENAI_API_KEY": shared},
        "phone-agent/call.py": "import os\nsid = os.environ['TWILIO_ACCOUNT_SID']\n",
        "old-hackathon/.env": {"OPENAI_API_KEY": leaked},
        "old-hackathon/README.md": "# Old hackathon project\n",
    }
    for name, content in files.items():
        p = work / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content if isinstance(content, str) else "".join(f"{k}={v}\n" for k, v in content.items()), encoding="utf-8")
    if shutil.which("git"):  # the classic mistake: .env committed, then deleted
        repo = work / "old-hackathon"
        git = lambda *a: subprocess.run(["git", "-C", str(repo), "-c", "user.name=demo", "-c", "user.email=demo@localhost", "-c", "commit.gpgsign=false", *a], check=True, capture_output=True)
        git("init", "-q")
        git("add", "-A", "-f")
        git("commit", "-qm", "first version")
        git("rm", "-q", "--cached", ".env")
        git("commit", "-qm", "remove .env")
        (repo / ".env").unlink()
    os.environ["KEYMAP_HOME"] = str(home)
    from . import paths
    paths.write(paths.CONFIG, {"workspace": str(work), "demo": {
        "github": [{"name": "shop", "visibility": "PRIVATE", "isFork": False, "secrets": ["STRIPE_SECRET_KEY"]},
                   {"name": "ai-chatbot", "visibility": "PRIVATE", "isFork": False, "secrets": ["OPENAI_API_KEY"]},
                   {"name": "old-hackathon", "visibility": "PUBLIC", "isFork": False, "secrets": []}],
        "vercel": [{"name": "shop", "repo": "shop", "env": [{"key": k, "target": ["production"]} for k in ("STRIPE_SECRET_KEY", "RESEND_API_KEY", "SUPABASE_SERVICE_ROLE_KEY")]}]}})
    paths.write(paths.NOTES, {"provider_monthly": {"OpenAI": 14.2, "ElevenLabs": 5, "Twilio": 3.1}})
    return [v for c in files.values() if isinstance(c, dict) for v in c.values()]


def run(port, open_browser):
    env = dict(os.environ)  # as it was before the demo pointed KEYMAP_HOME at its own folder
    base = Path(tempfile.mkdtemp(prefix="keymap-demo-"))
    try:
        make(base)
        from .scan import scan_all
        from . import server
        from .server import VAULT, serve
        server.DEMO_PASSWORD = PASSWORD
        with contextlib.redirect_stdout(io.StringIO()):
            scan_all()
        VAULT.setup(PASSWORD)
        VAULT.lock()
        print(f"Demo with made-up keys. Master password: {PASSWORD}")
        serve(port, open_browser)
    finally:
        shutil.rmtree(base, ignore_errors=True)
    if server.switch_to_real:
        open_real(server.switch_to_real, {**env, "KEYMAP_TOKEN": server.TOKEN}, server.open_command())


def open_real(port, env, command):
    """Starts the real app on the same address, so the open browser tab can carry on. -P: never import from the current folder."""
    print(f"\nThe demo is closed and its files are deleted. Next time, open Key Map with:\n{command}\n", flush=True)
    app = subprocess.Popen([sys.executable, "-P", "-m", "keymap", "--no-browser", "--port", str(port)], env=env)
    try:
        app.wait()
    except KeyboardInterrupt:  # Ctrl+C reaches both; a plain kill reaches only this one
        try:
            app.wait(3)
        except subprocess.TimeoutExpired:
            app.terminate()
            app.wait()
