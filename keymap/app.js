const TOKEN = new URLSearchParams(location.search).get("t");
// Kept for this browser tab only, so a refresh doesn't lock you out. The server still locks when idle.
let S = sessionStorage.getItem("session"), D = null, tab = sessionStorage.getItem("tab") || "overview", q = "";
const setSession = s => { S = s; if (s) sessionStorage.setItem("session", s); else sessionStorage.removeItem("session"); };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const PAID = /pay per use|subscription|credits|plan|usd|eur|rent/i;

async function api(path, body) {
  const headers = {"X-KeyMap-Token":TOKEN, "Content-Type":"application/json"};
  if (S) headers["X-KeyMap-Session"] = S;
  const r = await fetch(path, body === undefined ? {headers} : {method:"POST", headers, body:JSON.stringify(body)});
  const j = await r.json();
  if (r.status === 423) showLock();
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}
// ---- scan progress ----
let scanTimer, scanWas = false, scanHidden = 0;
const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
const list = a => a.slice(0, 6).map(k => `<code>${esc(k)}</code>`).join(", ") + (a.length > 6 ? ` and ${a.length - 6} more` : "");
function showScan(s){
  clearTimeout(scanTimer);
  const done = scanWas && !s.running; scanWas = s.running;
  if (S) { $("#scanBtn").disabled = s.running; $("#scanBtn").textContent = s.running ? "Scanning…" : "Scan now"; }
  const box = $("#scan"), n = s.steps.length;
  if (s.running || s.error) {
    const step = Math.max(1, s.step), cur = s.steps[step - 1];
    box.innerHTML = `<div class="card"><h2 role="status">${s.running ? `Step ${step} of ${n}: ${esc(cur.title)}` : `The scan stopped at step ${step}: ${esc(cur.title)}`}</h2>
      ${s.running ? `<div class="why"><span aria-hidden="true">${clock(s.seconds)}</span> so far. The first scan can take a few minutes.</div>` :
        `<div class="alert"><b>${esc(s.error)}</b></div><div class="why">Your saved keys and notes are fine. The map may be only partly updated until a scan finishes.</div>`}
      <div class="bar"><i style="width:${Math.round((step - 1) / n * 100)}%"></i></div>
      <ol class="steps">${s.steps.map((x, i) => { const k = i + 1 < step ? "done" : i + 1 === step ? (s.running ? "on" : "bad") : "";
        return `<li class="${k}"><span class="m">${s.skipped[i + 1] ? "–" : k === "done" ? "✓" : k === "on" ? '<i class="spin"></i>' : k === "bad" ? "✕" : "○"}</span>
          <span><b>${esc(x.title)}</b>${k === "on" || k === "bad" || s.skipped[i + 1] ? `<small>${esc(s.skipped[i + 1] || x.what)}${k === "on" && s.note ? ` Now: <code>${esc(s.note)}</code>` : ""}</small>` : ""}</span></li>`; }).join("")}</ol>
      <div class="why" style="margin-top:8px">The scan never saves or sends the values of your keys.</div>
      ${s.running ? "" : `<div class="row" style="margin-top:12px"><button data-do="hideScan" data-arg="${s.finished}">Close</button></div>`}</div>`;
    if (s.running) scanTimer = setTimeout(() => api("/api/scan").then(showScan).catch(() => {}), 1000);
    else if (scanHidden === s.finished) box.innerHTML = "";
  } else if (s.result && scanHidden !== s.finished) {
    const r = s.result;
    const changes = [r.new.length && many(r.new.length, "new key"), r.gone.length && many(r.gone.length, "key") + " gone", r.new_leaks && many(r.new_leaks, "new leak")].filter(Boolean);
    const more = [r.new.length && `New: ${list(r.new)}`, r.gone.length && `No longer found: ${list(r.gone)}`, ...new Set(Object.values(s.skipped).map(esc))].filter(Boolean);
    box.innerHTML = `<div class="card finished"><div><b role="status" class="ok">✓ Scan finished</b> · ${many(r.keys, "key")} in ${many(r.projects, "project")} · ${changes.join(", ") || "nothing changed"}
      ${more.length ? `<details><summary>Details</summary>${more.map(t => `<div class="why">${t}</div>`).join("")}</details>` : ""}</div>
      <button data-do="hideScan" data-arg="${s.finished}" aria-label="Close">✕</button></div>`;
  } else box.innerHTML = "";
  if (done) load().catch(() => {});
}
function hideScan(id){ scanHidden = +id; $("#scan").innerHTML = ""; }
const inHome = f => `<code>${esc(D.home)}/${f}</code>`;
const stored_where = () => `<dl class="store">
  <div><dt>Passwords and key values</dt><dd>Only the ones you saved or imported: in ${inHome("vault.json")}, encrypted with your master password. The scan never adds any.</dd></div>
  <div><dt>Your master password and recovery code</dt><dd>Nowhere. Key Map can't show them again.</dd></div>
  <div><dt>What the scan found</dt><dd>Key names, places and a short fingerprint (to spot the same key used twice), in ${inHome("data")} and ${inHome("KEYMAP.md")}. No values.</dd></div>
  <div><dt>Your notes and costs</dt><dd>${inHome("notes.json")}, not encrypted. Don't write passwords in notes.</dd></div>
  <div><dt>Copies of your other GitHub repos</dt><dd>${inHome("repos")}, used only for checking. If a leaked key is in a repo's history, it is in this copy too.</dd></div>
  <div><dt>Your original .env files</dt><dd>Unchanged, and still readable by anyone who can use this computer account.</dd></div></dl>`;
// ---- lock ----
let idle, lastPing = 0;
function active(){
  if (!S) return;
  clearTimeout(idle); idle = setTimeout(lockNow, ((D && D.idle_seconds) || 300) * 1000);
  if (Date.now() - lastPing > 30000) { lastPing = Date.now(); api("/api/ping", {}).catch(()=>{}); }
}
for (const e of ["click","keydown"]) addEventListener(e, active);
async function lockNow(){ if (S) api("/api/lock", {}).catch(()=>{}); showLock(); }
async function enter(){ $("#view").innerHTML = ""; document.body.classList.remove("locked"); lastPing = Date.now(); await load(); active(); if (S && !D.config.workspace) settings(); }
function showRecover(){
  $("#view").innerHTML = `<form class="card lock" id="recForm"><h2>Reset your master password</h2>
    <label for="rc">Recovery code</label><input id="rc" autocomplete="off" spellcheck="false" required>
    <label for="n1">New master password (10 characters or more)</label><input id="n1" type="password" minlength="10" autocomplete="off" required>
    <label for="n2">Type it again</label><input id="n2" type="password" autocomplete="off" required>
    <button class="pri">Reset password</button><button type="button" class="link" data-do="showLock">Back</button><p class="err" id="lockErr" role="alert"></p></form>`;
  $("#rc").focus();
  $("#recForm").onsubmit = async e => {
    e.preventDefault();
    const err = $("#lockErr"), b = e.target.querySelector("button"); err.textContent = "";
    if ($("#n1").value !== $("#n2").value) { err.textContent = "The two passwords don't match."; return; }
    b.disabled = true;
    try {
      setSession((await api("/api/recover", {code:$("#rc").value, new:$("#n1").value})).session);
      await enter(); toast("New master password set");
    } catch(x) { err.textContent = x.message; b.disabled = false; }
  };
}
const banner = demo => $("#demo").innerHTML = demo ? `<div class="demo"><span><b>This is a demo.</b> The projects and keys are made up.</span><button data-do="leaveDemo">Use my own projects</button></div>` : "";
async function showLock(){
  setSession(null); D = null; q = ""; clearTimeout(idle);
  document.body.classList.add("locked");
  $("#dlg").close(); $("#dlgForm").innerHTML = ""; $("#tabs").innerHTML = ""; $("#scan").innerHTML = ""; clearTimeout(scanTimer); $("#meta").textContent = "Locked"; $("#view").innerHTML = "";
  const {setup, recovery, demo, home} = await api("/api/state");
  banner(demo);
  const T = demo ? {title:"Try the demo", button:"Open the demo",
      text:`The demo password is <code>${esc(demo)}</code>, already filled in for you.`}
    : setup ? {title:"Welcome back", button:"Unlock",
      text:"Type the master password you made up when you first opened Key Map on this computer."}
    : {title:"First, make up a new password", button:"Create password and start",
      text:"You don't have one yet. Make one up now. You'll type it each time you open Key Map."};
  const about = `<div class="about"><h2>Find every API key on your computer</h2>
    <p>API keys are the passwords your projects use for services like OpenAI or Stripe. Key Map shows you:</p>
    <ul><li><b>where</b> each key is, and which project uses it</li><li>a <b>Copy</b> button, so you never hunt through old .env files</li><li>if a key <b>leaked</b> into your git history</li><li>what each service <b>costs</b>, once you type in your bills</li></ul>
    <p>It runs only on this computer. Nothing is uploaded.</p></div>`;
  $("#view").innerHTML = `${demo || !setup ? about : ""}<form class="card lock" id="lockForm"><h2>${T.title}</h2><p class="why">${T.text}</p>
    <label for="pw">${setup ? "Master password" : "New master password (10 characters or more)"}</label><input id="pw" type="${demo ? "text" : "password"}" autocomplete="off" value="${esc(demo || "")}" required ${setup ? "" : 'minlength="10"'}>
    ${setup ? "" : `<label for="pw2">Type the same password again</label><input id="pw2" type="password" autocomplete="off" required>`}
    ${demo ? "" : `<label class="check"><input type="checkbox" id="see"><span>Show password</span></label>`}
    <button class="pri">${T.button}</button>${setup && !demo ? `<button type="button" class="link" id="forgot">Forgot password?</button>` : ""}<p class="err" id="lockErr" role="alert"></p>
    <details ${setup ? "" : "open"}><summary>What is a master password?</summary>
      <p>One password that locks all the keys you save in Key Map, like the key to a safe.</p>
      <ul><li>It is <b>only for Key Map</b>. It is not your computer, GitHub or Google password.</li>
      <li>It stays on this computer. There is no account and nothing to sign up for.</li>
      <li>Nobody can look it up or reset it for you. ${setup ? "" : "Write it down, and make a recovery code on the next page."}</li></ul></details></form>`;
  $("#pw").focus();
  if (!demo) $("#see").onchange = e => { for (const p of [$("#pw"), $("#pw2")]) if (p) p.type = e.target.checked ? "text" : "password"; };
  if (setup && !demo) $("#forgot").onclick = () => recovery ? showRecover()
    : ($("#lockErr").innerHTML = `You didn't make a recovery code, so only the password opens the saved keys. To start over with a new password, close Key Map, rename <code>${esc(home)}/vault.json</code>, and open Key Map again. Your projects and <code>.env</code> files are not affected.`);
  $("#lockForm").onsubmit = async e => {
    e.preventDefault();
    const err = $("#lockErr"), b = e.target.querySelector("button"); err.textContent = "";
    if (!setup && $("#pw").value !== $("#pw2").value) { err.textContent = "The two passwords don't match."; return; }
    b.disabled = true;
    try {
      setSession((await api(setup ? "/api/unlock" : "/api/setup", {password:$("#pw").value})).session);
      await enter();
    } catch(x) { err.textContent = x.message; b.disabled = false; const p = $("#pw"); if (p) { p.value = ""; p.focus(); } }
  };
}
function toast(m){const t=$("#toast");t.textContent=m;t.classList.add("show");clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove("show"),2600)}
async function load(){ if (!S) return; const d = await api("/api/inventory"); if (!S) return; D = d; banner(D.demo); render(); showScan(D.scan); }

const stored = () => D.rows.filter(r => r.where.length);
const today = new Date().toISOString().slice(0,10);
const REVOKE = {"OpenAI key":"https://platform.openai.com/api-keys", "Anthropic key":"https://console.anthropic.com/settings/keys", "OpenRouter key":"https://openrouter.ai/settings/keys",
  "GitHub token":"https://github.com/settings/tokens", "AWS access key":"https://console.aws.amazon.com/iam/home#/security_credentials", "Google API key":"https://console.cloud.google.com/apis/credentials",
  "Stripe key":"https://dashboard.stripe.com/apikeys", "Resend key":"https://resend.com/api-keys", "Supabase JWT key":"https://supabase.com/dashboard", "Supabase secret key":"https://supabase.com/dashboard",
  "Twilio SID":"https://console.twilio.com"};
const REPO = {public:"public repo", private:"private repo", internal:"internal repo"};
const leakName = t => t === "env file committed" ? ".env file" : t;
// One line per file: a committed .env and the key inside it are the same problem.
function leakGroups(){
  const by = {};
  for (const h of D.leaks) (by[h.repo + "/" + h.file] ||= []).push(h);
  return Object.values(by);
}
function alerts(){
  const row = (text, button = "") => `<div class="alert leak"><div>${text}</div>${button}</div>`, a = [];
  for (const g of leakGroups()) a.push(row(`<b>Leaked key</b> in <code>${esc(g[0].repo)}</code> <span class="muted">${REPO[g[0].visibility] || "local repo"}</span>`,
    `<button data-do="fixLeak" data-arg="${esc(g[0].id)}">Fix</button>`));
  for (const r of stored()) if (r.rotate_by && r.rotate_by <= today) a.push(row(`<b>Time to replace</b> <code>${esc(r.name)}</code> in ${esc(r.project)}`));
  const fp = {};
  for (const r of stored()) if (r.fingerprint) (fp[r.fingerprint] ||= []).push(r);
  for (const g of Object.values(fp)) if (new Set(g.map(r=>r.project)).size > 1)
    a.push(row(`<b>Same key</b> in ${[...new Set(g.map(r=>r.project))].map(esc).join(" and ")} <span class="muted">turning it off breaks both</span>`));
  for (const r of stored()) if (r.still_used === false) a.push(row(`<b>Not used</b> <code>${esc(r.name)}</code> in ${esc(r.project)}, turn it off at ${esc(r.provider)}`));
  return a;
}
// What to do next. Only the first open step shows its text and button.
function guide(rows){
  const leaks = leakGroups(), first = leaks[0];
  const steps = [
    {title:"Find your keys", done:true},
    {title:leaks.length ? `Fix ${many(leaks.length, "leaked key")}` : "No leaked keys", done:!leaks.length, text:"Old code still contains a key. We'll show you how to turn it off.", button:"Show me how", act:"fixLeak", arg:first && first[0].id},
    {title:"Save a key in your vault", done:rows.some(r => r.in_vault), text:"The vault keeps your keys locked, in one place. Try it with one key.", button:"Choose a key", act:"go", arg:"projects"},
    {title:"Make a recovery code", done:D.recovery, text:"It lets you back in if you forget your master password.", button:"Make a code", act:"setRecovery", arg:""},
  ];
  if (D.demo) steps.push({title:"Try it with your own projects", text:"This closes the demo and opens the real app in this tab.", button:"Use my own projects", act:"leaveDemo", arg:""});
  const now = steps.findIndex(x => !x.done);
  if (now < 0) return "";
  return `<div class="card"><h2>What to do next</h2><ol class="steps guide">${steps.map((x, i) => `<li class="${x.done ? "done" : i === now ? "on" : ""}"${i === now ? ' aria-current="step"' : ""}><span class="m">${x.done ? "✓" : i + 1}</span>
    <span><b>${x.title}</b>${i === now ? `<small>${x.text}</small>${x.button ? `<button class="pri" data-do="${x.act}" data-arg="${esc(x.arg)}">${x.button}</button>` : ""}` : ""}</span></li>`).join("")}</ol></div>`;
}

function render(){
  const rows = stored();
  $("#meta").textContent = `Last scan ${D.last_scan || "never"}`;
  const T = {overview:"Overview", projects:"Keys", providers:"Costs", missing:"Missing"};
  $("#tabs").innerHTML = Object.entries(T).map(([k,v]) => `<button class="${k===tab?"on":""}" data-do="go" data-arg="${k}">${v}</button>`).join("");
  $("#view").innerHTML = ({overview, projects, providers, missing})[tab](rows);
}

function overview(rows){
  const projects = new Set(rows.map(r=>r.project));
  const monthly = Object.values(D.provider_monthly).reduce((a,b)=>a+(+b||0),0);
  const al = alerts();
  if (!D.last_scan) return `<div class="card"><h2>Nothing scanned yet</h2><p class="why">Projects folder: <code>${esc(D.config.workspace || "not set")}</code></p>
    <button class="pri" data-do="${D.config.workspace ? "scan" : "settings"}">${D.config.workspace ? "Scan now" : "Choose folder"}</button></div>`;
  return `<p class="lead">Every API key your projects use, where it is, and if it leaked.</p>${guide(rows)}
  <div class="tiles">
    <div class="tile"><div class="n">${rows.length}</div><div class="l">keys</div></div>
    <div class="tile"><div class="n">${projects.size}</div><div class="l">projects</div></div>
    <div class="tile"><div class="n">${esc(D.config.currency)}${monthly.toFixed(2)}</div><div class="l">per month</div></div>
  </div>
  <div class="card"><h2>Needs attention</h2>${al.join("") || `<div class="ok">✓ All clear</div>`}</div>
  ${D.demo ? "" : `<details class="card"><summary>How do I open Key Map again?</summary><p class="why">Type this in your terminal. Stop it with Ctrl+C.</p><code class="cmd">${esc(D.command)}</code></details>`}
  <details class="card"><summary>Where is everything stored?</summary>${stored_where()}
    <p class="why">The app locks itself after ${Math.round(D.idle_seconds/60)} minutes without use.</p></details>
  <p class="why">Is Key Map useful? <a href="https://github.com/AbdulFaiz123/keymap" target="_blank" rel="noopener noreferrer">Star it on GitHub</a>. It doesn't track you, so that's how we know.</p>`;
}

// ---- what a key looks like ----
const fits = (rule, v) => !rule.re || new RegExp("^(?:" + rule.re + ")$").test(v);
const ruleFor = name => D.formats.find(f => new RegExp("^(?:" + f.name + ")$").test(name));
// Fixed text goes in <code>; descriptions such as "random" stay plain.
const FIXED = /[-_:/.]|^(AC|AP|SK|EAA|AIza|BSA|eyJ|AA)\b/;
const part = t => /^(no fixed|random|a number|anything|your|the |numbers)/.test(t) || !FIXED.test(t) ? esc(t)
  : esc(t).replace(/^(\S+)( or )?(\S+)?/, (m,a,o,b) => o && b ? `<code>${a}…</code> or <code>${b}…</code>` : `<code>${a}</code>` + m.slice(a.length));
function hintBox(name){
  const f = ruleFor(name);
  if (!f) return `<div class="hint">No confirmed format for this key, so it isn't checked. Compare it with the provider's page before saving.</div>`;
  if (f.start === "anything") return `<div class="hint">${esc(f.note)}</div>`;
  return `<div class="hint"><b>${esc(f.label)}</b><br>Starts: ${part(f.start)}<br>Ends: ${part(f.end)}${f.length?`<br>Length: ${esc(f.length)}`:""}
    ${f.note?`<br>${esc(f.note)}`:""}<br>Source: <a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.source)}</a></div>`;
}
// Checks in the browser only. Formats can change, so a mismatch warns but never blocks.
function verdict(name, v){
  if (!v) return null;
  if (v !== v.trim() || /^["'].*["']$/.test(v)) return {bad:true, text:"There are extra spaces or quotes around the value. Remove them."};
  if (/^[A-Z][A-Z0-9_]*=/.test(v)) return {bad:true, text:"Paste only the value, without NAME= in front."};
  const f = ruleFor(name);
  if (f && f.re && fits(f, v)) return {bad:false, text:`Looks like ${an(f.label)}.`};
  const other = D.formats.find(o => o !== f && o.distinct && fits(o, v));
  if (other && (!f || f.re)) return {bad:true, text:`This looks like ${an(other.label)}, not ${f ? an(f.label) : name}.`};
  if (f && f.re) return {bad:true, text:`This doesn't look like ${an(f.label)}. Check the start, end and length above.`};
  return null;
}
function watchValue(getName){
  const f = $("#dlgForm"), i = f.querySelector("[name=value]"), out = f.querySelector(".verdict"), ok = f.querySelector("[value=ok]"), label = ok.textContent;
  const check = () => {
    const r = verdict(getName(), i.value);
    out.className = "verdict " + (r ? (r.bad ? "bad" : "good") : ""); out.textContent = r ? (r.bad ? "⚠ " : "✓ ") + r.text : "";
    ok.textContent = r && r.bad ? "Save anyway" : label;
  };
  i.addEventListener("input", check); return check;
}
const VALUE = label => `<label for="val">${label}</label><input id="val" name="value" type="password" autocomplete="off" required><div class="verdict" role="status"></div>`;
const an = t => (/^[AEIO]/.test(t) ? "an " : "a ") + t;
const nameOf = a => a.slice(a.indexOf("/") + 1);

function places(r){
  const short = w => w.startsWith("local ") ? w.slice(6).replace(r.project + "/", "") : w.startsWith("Vercel") ? "Vercel" : w.replace(" secret", "");
  return [...new Set(r.where.map(short))].map(w => `<span class="chip">${esc(w)}</span>`).join("");
}
function keyRow(r){
  const b = (act, text) => `<button data-do="${act}" data-arg="${esc(r.account)}">${text}</button>`;
  const acts = r.in_vault ? b("copyKey", "Copy") + b("showKey", "Show") : r.local_file && r.local_has_value ? b("copyKey", "Copy") + b("importKey", "Save to vault") : b("saveKey", "Save to vault");
  return `<tr>
    <td><code>${esc(r.name)}</code>${r.in_vault ? ' <span class="chip v">in vault</span>' : ""}${r.still_used===false?' <span class="chip over">not used</span>':""}</td>
    <td>${places(r)}</td>
    <td class="acts"><div>${acts}${b("editNotes", "Details")}</div></td></tr>`;
}

function projects(rows){
  const f = rows.filter(r => !q || (r.project+" "+r.name+" "+r.provider+" "+r.why).toLowerCase().includes(q.toLowerCase()));
  const by = {}; for (const r of f) (by[r.project] ||= []).push(r);
  return `<p class="lead">Need a key again? Find it here and copy it.</p><div class="tools"><input type="search" placeholder="Search, for example OpenAI" value="${esc(q)}" aria-label="Search"></div>` +
    Object.entries(by).map(([p, rs]) => `<div class="proj">${esc(p)}</div><div class="card keys"><table>
      <tr><th style="width:40%">Key</th><th>Found in</th><th style="width:260px"></th></tr>${rs.map(keyRow).join("")}</table></div>`).join("") ||
    `<p class="muted">No match.</p>`;
}

function providers(rows){
  const by = {}; for (const r of rows) (by[r.provider] ||= []).push(r);
  const list = Object.entries(by).sort((a,b) => (PAID.test(b[1][0].cost) - PAID.test(a[1][0].cost)) || a[0].localeCompare(b[0]));
  return `<div class="card"><h2>What do you pay per month?</h2><p class="why">Type the amount from each bill.</p><table>
    <tr><th>Provider</th><th>Cost model</th><th>Projects</th><th>${esc(D.config.currency)} / month</th></tr>
    ${list.map(([p, rs]) => `<tr><td><b>${esc(p)}</b></td><td data-l="Cost model">${esc(rs[0].cost)}</td>
      <td data-l="Projects">${[...new Set(rs.map(r=>r.project))].map(x=>`<span class="chip">${esc(x)}</span>`).join("")}</td>
      <td data-l="${esc(D.config.currency)} / month"><input type="number" min="0" step="0.01" style="width:100px" value="${D.provider_monthly[p] ?? ""}" data-cost="${esc(p)}" aria-label="Cost of ${esc(p)} per month"></td></tr>`).join("")}
  </table></div>`;
}

function missing(){
  const m = D.rows.filter(r => !r.where.length && r.code_uses && r.provider !== "Other");
  const by = {}; for (const r of m) (by[r.project] ||= []).push(r);
  return `<div class="card"><h2>Your code uses these, but we couldn't find them</h2>
  <p class="why">This is often fine: the key may be optional, or stored on another host.</p>
  <table><tr><th style="width:22%">Project</th><th>Key</th><th style="width:16%"></th></tr>${Object.entries(by).map(([p, rs]) => rs.map(r =>
    `<tr><td>${esc(p)}</td><td><code>${esc(r.name)}</code> <span class="chip">${esc(r.provider)}</span>${r.in_vault?'<span class="chip v">in vault</span>':""}</td>
     <td class="acts"><div>${r.in_vault?`<button data-do="editNotes" data-arg="${esc(r.account)}">Details</button>`:`<button data-do="saveKey" data-arg="${esc(r.account)}">Save to vault</button>`}</div></td></tr>`).join("")).join("")}</table></div>`;
}

// ---- actions ----
function dialog(html, onSubmit, closeOnly, okLabel = "Save"){
  const d = $("#dlg"), f = $("#dlgForm");
  f.innerHTML = html + (closeOnly ? `<div class="row"><button class="pri" value="cancel">${okLabel === "Save" ? "Close" : okLabel}</button></div>`
    : `<div class="row"><button type="button" data-do="closeDlg">Cancel</button><button class="pri" value="ok">${okLabel}</button></div><p class="err" role="alert" style="color:var(--warn);margin:8px 0 0"></p>`);
  f.onsubmit = async e => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    try { await onSubmit(new FormData(f)); d.close(); f.innerHTML = ""; } catch(err){ const x = f.querySelector(".err"); if (x) x.textContent = err.message; else toast(err.message); }
  };
  if (!d.open) d.showModal();
}
const find = a => D.rows.find(r => r.account === a);
function saveKey(a){
  dialog(`<h3 style="margin:0">Save value</h3><p class="why"><code>${esc(a)}</code> goes into your encrypted vault.</p>
    ${hintBox(nameOf(a))}${VALUE("Value")}`,
    async fd => { await api("/api/vault/set", {account:a, value:fd.get("value")}); toast("Saved in vault"); load(); });
  watchValue(() => nameOf(a));
}
async function importKey(a){
  const go = force => api("/api/vault/import", {account:a, force});
  try {
    const j = await go(false);
    if (j.warning) return dialog(`<h3 style="margin:0">Check this value first</h3><p class="why"><code>${esc(a)}</code>: ${esc(j.warning)}.</p>${hintBox(nameOf(a))}`,
      async () => { await go(true); toast("Imported into vault"); load(); }, false, "Import anyway");
    toast("Imported into vault"); load();
  } catch(e){ toast(e.message); }
}
async function copyKey(a){
  try { const j = await api("/api/vault/copy", {account:a}); toast(j.msg); } catch(e){ toast(e.message); }
}
async function showKey(a){
  try {
    const j = await api("/api/vault/reveal", {account:a});
    dialog(`<h3 style="margin:0"><code>${esc(a)}</code></h3><div class="reveal">${esc(j.value)}</div><p class="why">Closes on its own in 20 s.</p>`, async()=>{}, true);
    const box = $("#dlgForm .reveal"); setTimeout(() => { if (box.isConnected) { $("#dlg").close(); $("#dlgForm").innerHTML = ""; } }, 20000);
  } catch(e){ toast(e.message); }
}
function editNotes(a){
  const r = find(a);
  dialog(`<h3 style="margin:0"><code>${esc(r.name)}</code></h3><p class="why">${esc(r.provider)} key in ${esc(r.project)}</p>
    ${r.where.length ? `<div class="why">Found in:<br>${r.where.map(w => `<span class="chip">${esc(w.replace("local ", ""))}</span>`).join(" ")}</div>` : ""}
    <label>Why is it used?</label><textarea name="why" rows="2">${esc(r.why)}</textarea>
    <label>Cost</label><input name="cost" value="${esc(r.cost)}">
    <label>Rotate by</label><input name="rotate_by" type="date" value="${esc(r.rotate_by)}">
    <label>Still used?</label><select name="still_used"><option value="1" ${r.still_used!==false?"selected":""}>Yes</option><option value="0" ${r.still_used===false?"selected":""}>No, can be revoked</option></select>
    ${r.in_vault?`<label>Vault</label><button type="button" data-do="replaceKey" data-arg="${esc(a)}">Change value…</button> <button type="button" data-do="delKey" data-arg="${esc(a)}">Delete value…</button>`:""}`,
    async fd => { await api("/api/notes", {account:a, why:fd.get("why"), cost:fd.get("cost"), rotate_by:fd.get("rotate_by"), still_used:fd.get("still_used")==="1"}); toast("Saved"); load(); });
}
const PW = `<label>Your master password</label><input name="password" type="password" autocomplete="off" required>`;
function replaceKey(a){
  dialog(`<h3 style="margin:0">Change value</h3><p class="why">This overwrites the saved value of <code>${esc(a)}</code>. The old value can't be brought back.</p>
    ${hintBox(nameOf(a))}${VALUE("New value")}${PW}`,
    async fd => { await api("/api/vault/set", {account:a, value:fd.get("value"), password:fd.get("password")}); toast("Value changed"); load(); });
  watchValue(() => nameOf(a));
}
function delKey(a){
  dialog(`<h3 style="margin:0">Delete value</h3><p class="why">Removes <code>${esc(a)}</code> from the vault. This can't be undone.</p>${PW}`,
    async fd => { await api("/api/vault/delete", {account:a, password:fd.get("password")}); toast("Deleted from vault"); load(); }, false, "Delete");
}
function setRecovery(){
  dialog(`<h3 style="margin:0">${D.recovery ? "Make a new recovery code" : "Make a recovery code"}</h3>
    <p class="why">If you forget the master password, this code lets you set a new one. ${D.recovery ? "Your old code stops working." : ""}</p>${PW}`,
    async fd => { const {code} = await api("/api/recovery", {password:fd.get("password")}); D.recovery = true; render(); setTimeout(() => showCode(code)); }, false, "Make code");
}
function showCode(code){
  dialog(`<h3 style="margin:0">Your recovery code</h3><div class="code">${esc(code)}</div>
    <p class="why">Write it on paper or save it in your password manager. It is shown only now. Anyone with this code and your vault file can open the vault.</p>`, async()=>{}, true, "I saved it");
}
function settings(){
  const c = D.config, t = D.tools, first = !c.workspace;
  dialog(`<h3 style="margin:0">${first ? "What should Key Map scan?" : "Settings"}</h3>
    <label for="ws">Folder that holds your projects</label><input id="ws" name="workspace" required value="${esc(c.workspace || D.suggest)}" placeholder="~/projects" spellcheck="false">
    <label class="check"><input type="checkbox" name="github" ${c.github?"checked":""}><span>GitHub: secret names, and the history of all your repos
      <small class="why">${t.gh ? "Uses your gh sign-in. Keeps a copy of repos that aren't in the folder." : "Needs the GitHub CLI (gh). Skipped until it's installed."}</small></span></label>
    <label class="check"><input type="checkbox" name="vercel" ${c.vercel?"checked":""}><span>Vercel: environment variable names
      <small class="why">${t.vercel ? "Uses your vercel sign-in." : "Needs the Vercel CLI. Skipped until it's installed."}</small></span></label>
    <label for="cur">Currency for monthly costs</label><input id="cur" name="currency" maxlength="4" value="${esc(c.currency)}" style="width:90px">
    ${first ? "" : `<label>Vault</label><button type="button" data-do="changePw">Change master password…</button> <button type="button" data-do="setRecovery">${D.recovery ? "New recovery code…" : "Make a recovery code…"}</button>`}`,
    async fd => {
      await api("/api/config", {workspace:fd.get("workspace"), github:!!fd.get("github"), vercel:!!fd.get("vercel"), currency:fd.get("currency")});
      await load(); if (first) scan(); else toast("Saved");
    }, false, first ? "Save and scan" : "Save");
}
function fixLeak(id){
  const g = leakGroups().find(x => x.some(h => h.id === id)), h = g[0], keys = g.filter(x => x.type !== "env file committed");
  const links = [...new Set(keys.map(k => k.type))].filter(t => REVOKE[t]).map(t => `<a href="${REVOKE[t]}" target="_blank" rel="noopener noreferrer">${esc(t.replace(/ key$/, ""))} keys page</a>`).join(", ");
  dialog(`<h3 style="margin:0">Fix the leak in ${esc(h.repo)}</h3>
    <p class="why">${h.visibility === "public" ? "This repo is public, so anyone can read the key." : h.visibility ? "This repo is private, but everyone with access can read the key." : "We didn't find this repo on GitHub. The key is in its history on this computer."} Deleting the file doesn't help: git keeps old versions.</p>
    <ol class="todo"><li>Make a new key${links ? `: ${links}` : keys.length ? "" : " for everything that was in the file"}</li><li>Put the new key in your project</li><li><b>Turn off the old key</b></li></ol>
    ${keys.some(k => k.type === "Google API key") ? `<p class="why">Is it a Firebase web key? Those are public by design. Limit it to your domain instead.</p>` : ""}
    <details><summary>Where is it?</summary><p class="why">${g.map(x => `${esc(leakName(x.type))} in <code>${esc(x.file)}</code>, commit ${esc(x.commit)}`).join("<br>")}</p></details>
    <label for="why">When you're done</label><select id="why" name="reason"><option>I turned the old key off</option><option>It's not a real key</option><option>It's public by design</option></select>`,
    async fd => { for (const x of g) await api("/api/leak_done", {id:x.id, reason:fd.get("reason")}); toast("Done. Taken off your list."); load(); }, false, "Mark as done");
}
function changePw(){
  dialog(`<h3 style="margin:0">Change master password</h3>${PW}
    <label>New master password (10 characters or more)</label><input name="new" type="password" minlength="10" autocomplete="off" required>
    <label>Type it again</label><input name="again" type="password" autocomplete="off" required>`,
    async fd => {
      if (fd.get("new") !== fd.get("again")) throw new Error("The two passwords don't match");
      setSession((await api("/api/password", {password:fd.get("password"), new:fd.get("new")})).session); toast("Master password changed");
    });
}
function openAdd(){
  dialog(`<h3 style="margin:0">Add a key by hand</h3><p class="why">For keys the scan can't see: a subscription, a key on Render, a password you keep for a project.</p>
    <label>Project</label><input name="project" required placeholder="e.g. my-shop or personal">
    <label>Key name</label><input name="name" required pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="e.g. RENDER_API_KEY">
    <label>Provider</label><input name="provider" placeholder="e.g. Render">
    <label>Why is it used?</label><input name="why">
    <label>Cost</label><input name="cost" placeholder="e.g. 7 USD/month">
    <div id="addHint"></div><label>Value (optional, goes to the vault)</label><input name="value" type="password" autocomplete="off"><div class="verdict" role="status"></div>`,
    async fd => { await api("/api/manual", Object.fromEntries(fd)); toast("Added"); load(); });
  const n = $("#dlgForm [name=name]"), check = watchValue(() => n.value);
  n.addEventListener("input", () => { $("#addHint").innerHTML = ruleFor(n.value) ? hintBox(n.value) : ""; check(); });
}
async function setCost(p, v){ await api("/api/provider_cost", {provider:p, monthly:v}); D.provider_monthly[p] = +v; toast("Saved"); }
async function scan(){
  try { await api("/api/scan", {}); showScan(await api("/api/scan")); $("#scan").scrollIntoView({block:"start"}); } catch(e){ toast(e.message); }
}
// The page allows no inline scripts, so every button names its action here.
async function leaveDemo(){
  try { await api("/api/leave_demo", {}); } catch(e) { toast(e.message); return; }
  setSession(null); go("overview", false); clearTimeout(scanTimer); document.body.classList.add("locked"); $("#demo").innerHTML = $("#tabs").innerHTML = $("#scan").innerHTML = "";
  $("#dlg").close(); $("#view").innerHTML = `<p class="opening" role="status">Opening the real app…</p>`;
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 500));
    try { if (!(await api("/api/state")).demo) return location.reload(); } catch(e) { /* it is still starting */ }
  }
  $("#view").innerHTML = `<p class="opening">This is taking too long. Look in the terminal: open the newest link there.</p>`;
}
const go = (t, draw = true) => { tab = t; sessionStorage.setItem("tab", t); if (draw) render(); };
const closeDlg = () => { $("#dlg").close(); $("#dlgForm").innerHTML = ""; };
const DO = {leaveDemo, openAdd, settings, lockNow, scan, go, hideScan, showLock, setRecovery, changePw, closeDlg, fixLeak, copyKey, showKey, importKey, saveKey, editNotes, replaceKey, delKey};
addEventListener("click", e => { const b = e.target.closest?.("[data-do]"); if (b) DO[b.dataset.do](b.dataset.arg); });
addEventListener("input", e => { if (e.target.type === "search") { q = e.target.value; render(); const i = $("input[type=search]"); i.focus(); i.setSelectionRange(q.length, q.length); } });
addEventListener("change", e => { if (e.target.dataset.cost !== undefined) setCost(e.target.dataset.cost, e.target.value); });
(S ? enter().catch(e => { if (S) throw e; }) : showLock()).catch(e => $("#view").innerHTML = `<p>${esc(e.message)}</p>`);
