"""Merges the scan files into data/inventory.json and KEYMAP.md. Names, places and fingerprints only."""
import re, time

from . import paths

SECRET = re.compile(r"(KEY|TOKEN|SECRET|PASSWORD|PASSWD|DATABASE_URL|DB_URL|MONGO\w*_UR[IL]|DSN|_SID$|CREDENTIAL|PRIVATE)", re.I)
NOT_SECRET = re.compile(r"(PUBLIC_KEY$|_MODEL$|_PATH$|_DIR$|(?<!CLIENT)(?<!ACCESS_KEY)_ID$|ENABLED$|MODE$|KEY_ALIAS|MAX_TOKENS|TOKEN_LIMIT)", re.I)
# (part of the name, provider, usual cost, usual reason). First match wins; you can edit cost and reason in the app.
PROVIDERS = [
    ("CLAUDE_CODE_OAUTH", "Anthropic (Claude subscription)", "Your Claude plan", "Runs Claude Code"),
    ("ANTHROPIC", "Anthropic", "Pay per use", "Claude API calls"),
    ("OPENAI", "OpenAI", "Pay per use", "AI calls"),
    ("OPENROUTER", "OpenRouter", "Pay per use", "AI calls through one API"),
    ("GEMINI", "Google Gemini", "Free tier + pay per use", "AI calls"),
    ("GROQ", "Groq", "Free tier + pay per use", "AI calls"),
    ("MISTRAL", "Mistral", "Pay per use", "AI calls"),
    ("DEEPSEEK", "DeepSeek", "Pay per use", "AI calls"),
    ("PERPLEXITY", "Perplexity", "Pay per use", "AI search"),
    ("REPLICATE", "Replicate", "Pay per use", "Runs AI models"),
    ("ELEVENLABS", "ElevenLabs", "Subscription / credits", "Text-to-speech voices"),
    ("HF", "Hugging Face", "Free tier", "AI models"),
    ("HUGGINGFACE", "Hugging Face", "Free tier", "AI models"),
    ("LANGFUSE", "Langfuse", "Free tier", "Logs AI calls"),
    ("FIRECRAWL", "Firecrawl", "Free tier + credits", "Reads web pages"),
    ("APIFY", "Apify", "Free tier + pay per use", "Web scraping"),
    ("BRAVE", "Brave Search", "Pay per use", "Web search"),
    ("SUPABASE", "Supabase", "Free tier (paid if upgraded)", "Database + storage"),
    ("FIREBASE", "Firebase", "Free tier + pay per use", "Firebase config"),
    ("STRIPE", "Stripe", "Fee per payment", "Takes payments"),
    ("PAYPAL", "PayPal", "Fee per payment", "Takes payments"),
    ("RESEND", "Resend", "Free tier", "Sends emails"),
    ("SENDGRID", "SendGrid", "Subscription", "Sends emails"),
    ("MAILGUN", "Mailgun", "Subscription", "Sends emails"),
    ("SMTP", "Email SMTP", "Depends on host", "Sends emails"),
    ("TWILIO", "Twilio", "Pay per use + number rent", "Phone calls / SMS"),
    ("TELEGRAM", "Telegram", "Free", "Bot messages"),
    ("SLACK", "Slack", "Free", "Slack messages"),
    ("DISCORD", "Discord", "Free", "Discord bot"),
    ("INSTAGRAM", "Instagram/Meta", "Free", "Instagram posts"),
    ("IG", "Instagram/Meta", "Free", "Instagram posts"),
    ("CLERK", "Clerk", "Free tier", "User sign-in"),
    ("SENTRY", "Sentry", "Free tier", "Error reports"),
    ("POSTHOG", "PostHog", "Free tier", "Product analytics"),
    ("CLOUDFLARE", "Cloudflare", "Free tier", "Hosting / DNS"),
    ("CLOUDINARY", "Cloudinary", "Free tier", "Image hosting"),
    ("UPSTASH", "Upstash", "Free tier", "Key-value store"),
    ("KV", "Upstash (Vercel KV)", "Free tier", "Key-value store"),
    ("REDIS", "Redis", "Depends on host", "Key-value store"),
    ("VERCEL", "Vercel", "Free tier (paid if upgraded)", "Vercel access"),
    ("GITHUB", "GitHub", "Free", "GitHub access"),
    ("GH", "GitHub", "Free", "GitHub access"),
    ("AWS", "AWS", "Pay per use", "AWS access"),
    ("AZURE", "Azure", "Pay per use", "Azure access"),
    ("NOTION", "Notion", "Free", "Notion access"),
    ("VAPID", "Self-made secret", "Free", "Browser push notifications"),
    ("MONGO", "MongoDB", "Depends on host", "Database connection"),
    ("MONGODB", "MongoDB", "Depends on host", "Database connection"),
    ("DATABASE_URL", "Database", "Depends on host", "Database connection (includes the password)"),
    ("POSTGRES", "Database", "Depends on host", "Database connection"),
    ("DB", "Database", "Depends on host", "Database connection"),
    ("CRON_SECRET", "Self-made secret", "Free", "Protects your own cron jobs"),
    ("JWT", "Self-made secret", "Free", "Signs your own login tokens"),
    ("AUTH_SECRET", "Self-made secret", "Free", "Signs your own login sessions"),
    ("NEXTAUTH", "Self-made secret", "Free", "Signs your own login sessions"),
    ("SESSION_SECRET", "Self-made secret", "Free", "Signs your own login sessions"),
    ("APP_SECRET", "Self-made secret", "Free", "Protects your own app"),
    ("ENCRYPTION_KEY", "Self-made secret", "Free", "Encrypts your own data"),
]
RULES = [(re.compile(rf"(?:^|_){k}(?:_|$)"), *rest) for k, *rest in PROVIDERS]


def about(name):
    for rx, provider, cost, why in RULES:
        if rx.search(name.upper()):
            if provider == "Supabase":
                why = ("Full database access, server only" if re.search("SERVICE|SECRET", name)
                       else "Public browser key, safe to expose" if re.search("ANON|PUBLISHABLE", name) else why)
            return provider, cost, why
    return "Other", "?", ""


def is_secret(name):
    return bool(SECRET.search(name)) and not NOT_SECRET.search(name)


def build():
    r = lambda n, d: paths.read(paths.DATA / n, d)
    local, github, vercel = r("local.json", {"env": [], "refs": {}}), r("github.json", []), r("vercel.json", [])
    leaks, notes = r("history.json", []) + r("history_remote.json", []), paths.read(paths.NOTES, {})
    inv = {}

    def rec(project, name):
        return inv.setdefault((project, name), {"project": project, "name": name, "local_file": None, "local_has_value": False,
            "fingerprint": None, "github_secret": False, "vercel": [], "manual": False, "code_uses": False})

    for e in local["env"]:
        if is_secret(e["name"]):
            x = rec(e["project"], e["name"])
            if not x["local_has_value"]:  # .env, .env.local, ...: keep the first file that has a value
                x.update(local_file=e["file"], local_has_value=e["has_value"], fingerprint=e["fingerprint"])
    for project, names in local["refs"].items():
        for n in names:
            if is_secret(n):
                rec(project, n)["code_uses"] = True
    for g in github:
        for n in g["secrets"]:
            rec(g["name"], n)["github_secret"] = True
    for p in vercel:
        for e in p["env"]:
            if is_secret(e["key"]):
                rec(p.get("repo") or p["name"], e["key"])["vercel"].append(f"{p['name']} ({', '.join(e['target'])})")
    for m in notes.get("manual", []):
        rec(m["project"], m["name"]).update(manual=True, provider=m.get("provider"))

    rows = sorted(inv.values(), key=lambda x: (x["project"].lower(), x["name"]))
    for x in rows:
        n = notes.get("keys", {}).get(f"{x['project']}/{x['name']}", {})
        provider, cost, why = about(x["name"])
        x.update(provider=x.get("provider") or provider, cost=n.get("cost") or cost, why=n.get("why") or why,
                 rotate_by=n.get("rotate_by", ""), still_used=n.get("still_used", True))
        x["where"] = ([f"local {x['local_file']}"] if x["local_file"] else []) + (["GitHub secret"] if x["github_secret"] else []) \
            + [f"Vercel {v}" for v in x["vercel"]] + (["added by hand"] if x["manual"] else [])
    paths.write(paths.DATA / "inventory.json", rows)

    fixed = notes.get("fixed_leaks", {})
    cell = lambda t: str(t).replace("|", "\\|").replace("\n", " ")
    md = ["# Key Map", "", f"Made {time.strftime('%Y-%m-%d')}. Names and places only, no values.", "", "## Possible leaks in git history", ""]
    md += [f"- **{h['repo']}**: {h['type']} in `{h['file']}` (commit {h['commit']})" for h in leaks if h["id"] not in fixed] or ["None found."]
    project = None
    for x in rows:
        if not x["where"]:
            continue
        if x["project"] != project:
            project = x["project"]
            md += ["", f"## {project}", "", "| Key | Provider | Stored in | Why | Cost |", "|---|---|---|---|---|"]
        md.append("| " + " | ".join(cell(c) for c in (f"`{x['name']}`", x["provider"], "; ".join(x["where"]), x["why"], x["cost"])) + " |")
    paths.REPORT.write_text("\n".join(md) + "\n", encoding="utf-8")
