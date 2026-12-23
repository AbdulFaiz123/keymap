# 🔑 Key Map

**Where are all your API keys right now?** Key Map scans your computer and shows every API key you use: which project uses it, where it is stored, what it costs, and if it ever leaked into your git history.

It runs only on your computer. No account, no cloud, no tracking.

![Key Map overview: what to do next, how many keys you have, and what needs attention](https://raw.githubusercontent.com/AbdulFaiz123/keymap/main/docs/overview.png)

## Try it in 30 seconds, with fake data

You only need [uv](https://docs.astral.sh/uv/getting-started/installation/). It brings its own Python.

```bash
uvx --from git+https://github.com/AbdulFaiz123/keymap keymap demo
```

It opens made-up projects with made-up keys. The demo password is already filled in: click **Open the demo**. Nothing of yours is read.

Ready for the real thing? Click **Use my own projects** at the top. The demo is deleted and the real app opens in the same tab.

## Why I built it

I make a lot of small projects. Each one needs an OpenAI key, a database key, an email key. After a while I couldn't answer simple questions:

- Which project uses this key? Can I delete it?
- Which services am I paying for?
- Did I ever commit a key to GitHub?

When I scanned my own projects, I found real keys sitting in the git history of old repos. I had forgotten about them.

I'm not alone. GitGuardian counted [about 29 million new secrets on public GitHub in 2025](https://blog.gitguardian.com/the-state-of-secrets-sprawl-2026/), 34% more than the year before.

## What it shows you

| | |
|---|---|
| **Every key, by project** | Found in `.env` files, shell profiles, GitHub Actions secrets and Vercel |
| **Copy any key** | Need a key in another project? Find it and click **Copy**, instead of hunting through old `.env` files |
| **Leaks** | Keys and `.env` files in your git history, public repos first, with a link to turn the key off |
| **Shared keys** | The same key used in two projects, so you know what breaks if you turn it off |
| **Costs** | What each provider charges for, plus your own monthly numbers |
| **Missing keys** | Your code reads it, but it isn't stored anywhere |
| **Wrong keys** | Warns if you paste, say, an Anthropic key where a Twilio one belongs |
| **A vault** | Optional. Save the values, encrypted with your own master password |

![The Keys page: each project's keys and where they were found](https://raw.githubusercontent.com/AbdulFaiz123/keymap/main/docs/keys.png)

## Install

Install it to open Key Map any time by typing `keymap`:

```bash
uv tool install git+https://github.com/AbdulFaiz123/keymap
keymap
```

`pipx install git+https://github.com/AbdulFaiz123/keymap` works too.

The app opens in your browser and asks for two things:

1. **A new master password.** You make it up right there. It locks the keys you save in Key Map, and it's only for Key Map: not your computer or GitHub password. Nobody can reset it, so make a recovery code too.
2. **The folder that holds your projects.** Then the first scan starts.

After that, **What to do next** on the Overview page takes you through it one step at a time.

Optional, for more coverage: sign in to the [GitHub CLI](https://cli.github.com) (`gh auth login`) and the [Vercel CLI](https://vercel.com/docs/cli) (`vercel login`). Without them, those steps are skipped.

| Command | What it does |
|---|---|
| `keymap` | Opens the app |
| `keymap demo` | Opens the app with fake data |
| `keymap scan` | Scans once, without the app |
| `keymap schedule` | Scans every Monday and notifies you about new keys and leaks (macOS; prints a cron line on Linux) |

## Is it safe?

You shouldn't trust a stranger's tool with your keys. So here is exactly what it does. The code is small, and you can read it.

- **The scan reads key values, but never saves them.** It keeps names, places and a short fingerprint, which is how it knows two projects share a key. A [test](https://github.com/AbdulFaiz123/keymap/blob/main/tests/test_keymap.py) checks that no value ends up in any file.
- **Nothing is sent to me or anyone else.** There is no server and no analytics. Key Map only runs `git`, `gh` and `vercel`, with the sign-ins you already have.
- **The app only listens on your own computer** (127.0.0.1), and needs a random token that changes every time you start it.
- **The vault is encrypted** with AES-256-GCM. The key comes from your master password through scrypt. The password is not stored.
- **Your files are never changed.**

Everything Key Map writes is in `~/.keymap`, outside your projects, so you can't commit it by accident. Delete that folder to remove all of it.

### What it does not protect you from

- **Your `.env` files stay as they are**, readable by any program on your account. Key Map is a map, not a replacement for them.
- **Malware on your computer.** While the vault is unlocked, a program running as you could read it.
- **A lost password.** Without your master password or recovery code, the vault can't be opened. By anyone.
- **Every possible leak.** It knows the formats of common keys. A random password in your code looks like any other text.

It has not been audited by a security company. Found a problem? See [SECURITY.md](https://github.com/AbdulFaiz123/keymap/blob/main/SECURITY.md).

## Do you need something else?

| If you want to | Use |
|---|---|
| Block leaks before every commit, or scan a company's repos | [Gitleaks](https://github.com/gitleaks/gitleaks) or [TruffleHog](https://github.com/trufflesecurity/trufflehog) |
| Share secrets with a team and deliver them to servers | [Infisical](https://github.com/Infisical/infisical) |
| Know which keys you have, where they are, and what they're for | Key Map |

They work well together.

## Limits

- Tested on macOS, Linux and Windows by the [automatic tests](https://github.com/AbdulFaiz123/keymap/blob/main/.github/workflows/test.yml). I use it myself only on macOS.
- It doesn't see keys stored only at other hosts, such as Render, Netlify or AWS. Add those by hand.
- Costs are the usual pricing type of each provider plus the numbers you type. It doesn't read your bills.
- GitHub repos over 500 MB and forks are not checked for leaks.

## Help out

The easiest first contribution: [`keymap/formats.json`](https://github.com/AbdulFaiz123/keymap/blob/main/keymap/formats.json) describes what each provider's key looks like. Add one that's missing, with a link to the official docs. See [CONTRIBUTING.md](https://github.com/AbdulFaiz123/keymap/blob/main/CONTRIBUTING.md).

[MIT license](https://github.com/AbdulFaiz123/keymap/blob/main/LICENSE)
