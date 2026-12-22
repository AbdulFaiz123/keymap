# Contributing

Thanks for helping. Small changes are the easiest to accept.

## Add a key format

Add an entry to [`keymap/formats.json`](keymap/formats.json):

- `name`: which variable names it applies to (regex)
- `label`: what to call it, for example `Resend API key`
- `start`, `end`, `length`: shown to people, in plain words
- `re`: the full format (regex), or empty if there is no confirmed one
- `source`, `url`: the provider's own docs, if possible
- `distinct`: `true` only if no other provider's key looks like this
- `note`: anything else people should know, or empty

Never paste a real key, not even an old one.

## Run it from source

```bash
git clone https://github.com/AbdulFaiz123/keymap
cd keymap
uv run keymap demo
uv run python -m unittest discover -s tests
```

## Rules for code

- A scan must never save or print a value. The tests check this.
- No new dependencies without talking about it first.
- No network calls, except through `git`, `gh` and `vercel`.
- No inline scripts in the page.
