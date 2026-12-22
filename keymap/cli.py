"""Commands: keymap | keymap demo | keymap scan | keymap weekly | keymap schedule"""
import argparse, os, platform, plistlib, shutil, subprocess, sys, time
from pathlib import Path

LABEL = "io.github.keymap.weekly"


def notify(text):
    if shutil.which("osascript"):  # the text is passed as an argument, never as script code
        subprocess.run(["osascript", "-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "Key Map"', "-e", "end run", text])
    elif shutil.which("notify-send"):
        subprocess.run(["notify-send", "Key Map", text])


def scan():
    from . import scan as s
    try:
        s.scan_all()
    except (s.ScanError, RuntimeError) as e:
        sys.exit(str(e))


def weekly():
    from . import paths, scan as s
    before, news = s.snapshot(), []
    try:
        s.scan_all()
    except (s.ScanError, RuntimeError) as e:
        news.append(f"Scan failed: {e}")
    else:
        after = s.snapshot()
        for label, items in (("new leak(s)", after["leaks"] - before["leaks"]), ("new key(s)", after["keys"] - before["keys"]),
                             ("key(s) gone", before["keys"] - after["keys"])):
            if items:
                names = sorted({i.split(":")[0] for i in items})
                news.append(f"{len(items)} {label}: {', '.join(names[:4])}{'…' if len(names) > 4 else ''}")
    text = " · ".join(news)
    with open(paths.DATA / "changes.log", "a", encoding="utf-8") as f:
        f.write(f"{time.strftime('%Y-%m-%d %H:%M')} {text or 'no changes'}\n")
    if text:
        notify(text[:220])
    print(text or "no changes")


def schedule(off):
    from . import paths
    cmd = [sys.executable, "-m", "keymap", "weekly"]
    if platform.system() != "Darwin":
        if off:
            sys.exit("Remove the Key Map line with: crontab -e")
        print("Add this line with `crontab -e` to scan every Monday at 10:00:\n")
        print(f"0 10 * * 1 PATH={os.environ.get('PATH', '')} {' '.join(cmd)}")
        return
    plist = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
    domain = f"gui/{os.getuid()}"
    subprocess.run(["launchctl", "bootout", f"{domain}/{LABEL}"], capture_output=True)
    if off:
        plist.unlink(missing_ok=True)
        print("Weekly scan is off.")
        return
    paths.prepare()
    plist.parent.mkdir(parents=True, exist_ok=True)
    plist.write_bytes(plistlib.dumps({
        "Label": LABEL, "ProgramArguments": cmd, "StartCalendarInterval": {"Weekday": 1, "Hour": 10, "Minute": 0},
        "EnvironmentVariables": {"PATH": os.environ.get("PATH", ""), "KEYMAP_HOME": str(paths.HOME)},
        "WorkingDirectory": str(paths.HOME), "StandardErrorPath": str(paths.DATA / "weekly.err")}))
    r = subprocess.run(["launchctl", "bootstrap", domain, str(plist)], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"macOS refused the weekly job: {r.stderr.strip()}")
    print("Weekly scan is on: every Monday at 10:00. Turn it off with: keymap schedule --off")


def main():
    p = argparse.ArgumentParser(prog="keymap", description="A map of every API key on your computer: which project uses it, where it is stored, and if it leaked.")
    p.add_argument("command", nargs="?", default="open", choices=["open", "demo", "scan", "weekly", "schedule"],
                   help="open the app (default), try it with fake data, scan once, scan and notify, or turn on the weekly scan")
    p.add_argument("--port", type=int, default=7777)
    p.add_argument("--no-browser", action="store_true", help="don't open the browser")
    p.add_argument("--off", action="store_true", help="with schedule: turn the weekly scan off")
    a = p.parse_args()
    if a.command == "scan":
        scan()
    elif a.command == "weekly":
        weekly()
    elif a.command == "schedule":
        schedule(a.off)
    else:
        if a.command == "demo":
            from .demo import run
            return run(a.port, not a.no_browser)
        from .server import serve
        serve(a.port, not a.no_browser)
