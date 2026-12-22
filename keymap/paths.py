"""Where Key Map keeps its own files. Never inside a project folder, so nobody commits their vault by accident."""
import json, os
from pathlib import Path

HOME = Path(os.environ.get("KEYMAP_HOME") or Path.home() / ".keymap")
DATA = HOME / "data"
VAULT = HOME / "vault.json"
NOTES = HOME / "notes.json"
CONFIG = HOME / "config.json"
REPORT = HOME / "KEYMAP.md"
REPOS = HOME / "repos"  # copies of GitHub repos that are not in the workspace
DEFAULTS = {"workspace": "", "github": True, "vercel": True, "currency": "$"}


def prepare():
    DATA.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(HOME, 0o700)
    except OSError:
        pass


def short(path):
    """~/.keymap instead of /Users/me/.keymap"""
    try:
        return "~/" + Path(path).relative_to(Path.home()).as_posix()
    except ValueError:
        return str(path)


def read(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write(path, obj):
    prepare()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def config():
    return {**DEFAULTS, **read(CONFIG, {})}


def suggest_workspace():
    for name in ("Projects", "projects", "code", "Code", "dev", "Developer", "workspace", "src", "repos", "git", "Documents/GitHub"):
        p = Path.home() / name
        if p.is_dir():
            return str(p)
    return ""


def check_workspace(text):
    if not str(text).strip():
        raise RuntimeError("Type the folder that holds your projects")
    p = Path(str(text).strip()).expanduser()
    if not p.is_dir():
        raise RuntimeError(f"There is no folder at {p}")
    p = p.resolve()
    if p == Path.home().resolve() or p == Path(p.anchor):
        raise RuntimeError("That folder is too big. Pick the one that holds your projects.")
    return str(p)
