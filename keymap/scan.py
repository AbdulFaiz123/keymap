"""The scan. Records key NAMES, places and short fingerprints. Values are read to recognise them, never saved.

The only programs it talks to are git, gh and vercel, with the sign-ins you already have.
Lines starting with "@@" tell the app what is happening right now.
"""
import hashlib, hmac, json, os, re, secrets, shutil, subprocess, time
from pathlib import Path

from . import paths
from .report import build

STEPS = [
    ("Your project files", "Reads the .env files and code in your projects folder to see which keys each project uses."),
    ("Past versions of your projects", "Looks through the git history on this computer for keys that were saved by mistake."),
    ("GitHub secret names", "Asks GitHub for the names of the secrets in your repos. GitHub never gives out the values."),
    ("Your other GitHub repos", "Downloads or updates a copy of your repos that aren't in the projects folder, so they can be checked too."),
    ("Past versions of those repos", "Looks through their git history for keys that were saved by mistake."),
    ("Vercel setting names", "Asks Vercel for the names of the environment variables in your projects, not their values."),
    ("Your Key Map", "Puts it all together: which key, which project, where it is stored."),
]
MAX_REPO_MB = 500
SKIP_DIRS = {"node_modules", ".git", ".next", "dist", "build", ".venv", "venv", "__pycache__", ".turbo", ".vercel",
             "coverage", ".cache", "out", "target", "vendor", ".tox", ".gradle", "Pods", "site-packages"}
CODE_EXT = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py", ".yml", ".yaml", ".sh", ".go", ".rb", ".php", ".rs", ".java", ".kt"}
SHELL_PROFILES = [".zshrc", ".zprofile", ".zshenv", ".bash_profile", ".bashrc", ".profile"]
SECRET_HINT = re.compile(r"(KEY|TOKEN|SECRET|PASS|PWD|DSN|CREDENTIAL|DATABASE_URL|DB_URL)", re.I)
PLACEHOLDER = re.compile(r"^(|your[-_ ].*|x{3,}.*|changeme|<.*>|\.\.\.|todo|example.*|placeholder.*|sk-\.\.\.)$", re.I)
ENV_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
ENV_REF = re.compile(r"(?:process\.env\.|import\.meta\.env\.|os\.environ(?:\.get)?[\[(]\s*['\"]|os\.getenv\(\s*['\"]|"
                     r"\bgetenv\(\s*['\"]|os\.Getenv\(\s*\"|ENV\[\s*['\"]|env::var\(\s*\"|secrets\.|\benv\.)([A-Z][A-Z0-9_]{2,})")
LEAKS = {k: re.compile(v) for k, v in {
    "OpenAI key": r"\bsk-(?!ant-|or-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}",
    "Anthropic key": r"\bsk-ant-[a-z0-9]+-[A-Za-z0-9_-]{40,}",
    "OpenRouter key": r"\bsk-or-v1-[0-9a-f]{64}",
    "GitHub token": r"\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_[A-Za-z0-9_]{60,}",
    "AWS access key": r"\bAKIA[0-9A-Z]{16}\b",
    "Google API key": r"\bAIza[0-9A-Za-z_-]{35}",
    "Stripe key": r"\b(?:sk|rk)_live_[0-9A-Za-z]{20,}",
    "Slack token": r"\bxox[baprs]-[0-9A-Za-z-]{20,}",
    "Resend key": r"\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}",
    "Apify token": r"\bapify_api_[A-Za-z0-9]{30,}",
    "Supabase JWT key": r"\beyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.eyJ[A-Za-z0-9_-]{40,}\.[A-Za-z0-9_-]{20,}",
    "Supabase secret key": r"\bsb_secret_[A-Za-z0-9_-]{20,}",
    "Twilio SID": r"\b(?:AC|SK)[0-9a-f]{32}\b",
    "Telegram bot token": r"\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b",
    "Meta token": r"\bEAA[A-Za-z0-9]{100,}|\bIGAA[A-Za-z0-9_-]{100,}",
    "Private key": r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----",
    "Database URL with password": r"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?)://[^:\s/]+:[^@\s]{8,}@(?!localhost|127\.0\.0\.1)[A-Za-z0-9.-]+\.[a-z]{2,}",
}.items()}
DUMMY = re.compile(r"(test|fake|dummy|example|xxxx|abcd|1234|0000|aaaa|your|redact|password)", re.I)
IS_EXAMPLE = re.compile(r"example|sample|template|\.dist$", re.I)


class ScanError(Exception):
    pass


def say(kind, text):
    print(f"@@{kind} {text}", flush=True)


def fingerprint(value):
    """Tells you two places hold the same key. Mixed with a random secret of this install, so it can't be looked up elsewhere."""
    f = paths.DATA / "fingerprint.key"
    if not f.exists():
        f.write_text(secrets.token_hex(32))
    return hmac.new(f.read_text().encode(), value.encode(), hashlib.sha256).hexdigest()[:12]


def env_value(raw):
    """The value as programs see it: quotes removed, trailing comment removed."""
    raw = raw.strip()
    if raw[:1] in "\"'`" and raw[:1]:
        end = raw.find(raw[0], 1)
        return raw[1:end] if end > 0 else raw[1:]
    return re.split(r"\s+#", raw, maxsplit=1)[0].strip()


def run(cmd, timeout=120):
    exe = shutil.which(cmd[0])
    if not exe:
        return None
    try:
        return subprocess.run([exe, *cmd[1:]], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        return None


def is_env_file(name):
    return name == ".env" or name.startswith(".env.") or name.endswith(".env") or name == ".dev.vars"


# ---------- step 1 ----------
def read_env(path, project, label, found, only_secrets=False):
    try:
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        return
    for line in lines:
        m = ENV_LINE.match(line)
        if not m or (only_secrets and not SECRET_HINT.search(m.group(1))):
            continue
        value = env_value(m.group(2))
        empty = bool(PLACEHOLDER.match(value))
        found.append({"project": project, "file": label, "name": m.group(1), "has_value": not empty,
                      "fingerprint": None if empty else fingerprint(value)})


def scan_files(root):
    """Returns env entries, names used by code, and the git repos found on the way."""
    env, refs, repos, project = [], {}, [], {}
    for dirpath, dirs, files in os.walk(root):
        here = Path(dirpath)
        if ".git" in dirs or ".git" in files:
            repos.append(here)
            name = here.name
        elif here == root:
            name = "(projects folder)"
        else:
            name = here.name if here.parent == root and project[root] == "(projects folder)" else project[here.parent]
        project[here] = name
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for fn in files:
            p = here / fn
            if is_env_file(fn):
                if not IS_EXAMPLE.search(fn):
                    read_env(p, name, p.relative_to(root).as_posix(), env)
            elif p.suffix.lower() in CODE_EXT:
                try:
                    text = p.read_text(encoding="utf-8", errors="ignore") if p.stat().st_size < 1_500_000 else ""
                except OSError:
                    continue
                refs.setdefault(name, set()).update(ENV_REF.findall(text))
    for prof in SHELL_PROFILES:
        if (Path.home() / prof).exists():
            read_env(Path.home() / prof, "(shell profile)", f"~/{prof}", env, only_secrets=True)
    return {"env": env, "refs": {k: sorted(v) for k, v in refs.items() if v}}, repos


# ---------- steps 2 and 5 ----------
def git_lines(repo, *args):
    p = subprocess.Popen([shutil.which("git"), "-C", str(repo), *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, text=True, encoding="utf-8", errors="ignore")
    for line in p.stdout:
        yield line.rstrip("\n")
    p.wait()


def scan_history(repos):
    out = []
    for repo in repos:
        say("NOTE", repo.name)
        commit = fname = None
        seen = set()

        def add(kind, fp=None):
            key = (kind, fp or fname)
            if key not in seen:
                seen.add(key)
                out.append({"id": f"{repo.name}:{kind}:{fp or fname}", "repo": repo.name, "type": kind, "file": fname, "commit": commit})

        for line in git_lines(repo, "log", "--all", "--name-only", "--diff-filter=A", "--no-color", "--pretty=format:@@C %h"):
            if line.startswith("@@C "):
                commit = line[4:]
                continue
            fname = line
            base = line.rsplit("/", 1)[-1]
            if is_env_file(base) and not IS_EXAMPLE.search(base):
                add("env file committed")
        # -p walks every commit; read line by line so big repos don't fill the memory
        for line in git_lines(repo, "log", "--all", "-p", "--no-color", "--no-ext-diff", "--unified=0", "--pretty=format:@@C %h"):
            if line.startswith("@@C "):
                commit = line[4:]
            elif line.startswith("+++ "):
                fname = line[6:] if line.startswith("+++ b/") else line[4:]
            elif line.startswith("+") and not re.search(r"\.lock$|-lock\.|\.min\.js$|\.map$", fname or ""):
                for kind, rx in LEAKS.items():
                    for m in rx.finditer(line[:5000]):
                        if not DUMMY.search(m.group(0)):
                            add(kind, fingerprint(m.group(0)))
    return out


# ---------- steps 3, 4, 6 ----------
def unavailable(old_file, message):
    """Never signed in: skip. Worked before: stop, so the map doesn't quietly lose those keys."""
    if paths.read(paths.DATA / old_file, []):
        raise ScanError(message)
    say("SKIP", message)
    return []


def scan_github():
    if not shutil.which("gh"):
        say("SKIP", "Skipped: the GitHub CLI (gh) isn't installed.")
        return []
    p = run(["gh", "repo", "list", "--limit", "1000", "--json", "name,nameWithOwner,visibility,isFork,diskUsage"])
    if not p or p.returncode:
        return unavailable("github.json", "Couldn't read your GitHub repos. Sign in with: gh auth login")
    repos = json.loads(p.stdout)
    for r in repos:
        say("NOTE", r["name"])
        s = run(["gh", "secret", "list", "-R", r["nameWithOwner"], "--json", "name"])
        r["secrets"] = [x["name"] for x in json.loads(s.stdout)] if s and s.returncode == 0 and s.stdout.strip() else []
    return repos


def copy_repos(github, local_names):
    paths.REPOS.mkdir(parents=True, exist_ok=True)
    wanted = {r["name"]: r for r in github if not r["isFork"] and r["name"] not in local_names}
    for d in paths.REPOS.iterdir():  # repos you deleted on GitHub, or now have in the projects folder
        if d.name not in wanted:
            shutil.rmtree(d, ignore_errors=True)
    for name, r in sorted(wanted.items()):
        if r.get("diskUsage", 0) > MAX_REPO_MB * 1024:
            continue
        say("NOTE", name)
        dest = paths.REPOS / name
        if (dest / ".git").exists():
            run(["git", "-C", str(dest), "fetch", "-q", "--all"], timeout=600)
        else:
            run(["gh", "repo", "clone", r["nameWithOwner"], str(dest), "--", "-q", "--no-checkout"], timeout=900)
    return sorted(d for d in paths.REPOS.iterdir() if (d / ".git").exists())


def vercel_api(path):
    p = run(["vercel", "api", path])
    i = p.stdout.find("{") if p else -1
    try:
        return json.loads(p.stdout[i:]) if i >= 0 else {}
    except ValueError:
        return {}


def scan_vercel():
    if not shutil.which("vercel"):
        say("SKIP", "Skipped: the Vercel CLI isn't installed.")
        return []
    projects, after = [], None
    while True:
        d = vercel_api("/v9/projects?limit=100" + (f"&until={after}" if after else ""))
        if "projects" not in d:
            return unavailable("vercel.json", "Couldn't read your Vercel projects. Sign in with: vercel login")
        projects += d["projects"]
        after = (d.get("pagination") or {}).get("next")
        if not after:
            break
    out = []
    for p in projects:
        say("NOTE", p["name"])
        envs = vercel_api(f"/v10/projects/{p['id']}/env").get("envs", [])
        out.append({"name": p["name"], "repo": (p.get("link") or {}).get("repo"),
                    "env": [{"key": e["key"], "target": e.get("target") or []} for e in envs]})
    return out


def scan_all():
    paths.prepare()
    cfg = paths.config()
    root = Path(paths.check_workspace(cfg["workspace"]))
    demo = cfg.get("demo")  # ready-made GitHub and Vercel answers for `keymap demo`
    save = lambda name, obj: paths.write(paths.DATA / name, obj)
    off = lambda: say("SKIP", "Skipped: turned off in Settings.")

    say("STEP", 1)
    local, repos = scan_files(root)
    save("local.json", local)
    say("STEP", 2)
    if shutil.which("git"):
        save("history.json", scan_history(repos))
    else:
        say("SKIP", "Skipped: git isn't installed.")
    say("STEP", 3)
    github = demo["github"] if demo else scan_github() if cfg["github"] else off() or []
    save("github.json", github)
    say("STEP", 4)
    copies = copy_repos(github, {r.name for r in repos}) if github and not demo else []
    say("STEP", 5)
    save("history_remote.json", scan_history(copies))
    say("STEP", 6)
    save("vercel.json", demo["vercel"] if demo else scan_vercel() if cfg["vercel"] else off() or [])
    say("STEP", 7)
    build()
    save("last_scan.json", {"at": time.strftime("%Y-%m-%d %H:%M")})


def snapshot():
    """What we know now, to tell later what changed."""
    r = lambda n: paths.read(paths.DATA / n, [])
    fixed = paths.read(paths.NOTES, {}).get("fixed_leaks", {})
    return {"keys": {f"{x['project']}/{x['name']}" for x in r("inventory.json") if x["where"]},
            "leaks": {h["id"] for h in r("history.json") + r("history_remote.json") if h["id"] not in fixed},
            "repos": len(r("github.json")), "vercel": len(r("vercel.json"))}
