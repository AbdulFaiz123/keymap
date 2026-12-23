const TOKEN = new URLSearchParams(location.search).get("t");
let S = null, D = null, tab = "overview", q = "";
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
      ${s.running ? `<div class="why"><span aria-hidden="true">${clock(s.seconds)}</span> so far. The first scan can take a few minutes. You can keep using the app.</div>` :
        `<div class="alert"><b>${esc(s.error)}</b></div><div class="why">Your saved keys and notes are fine. The map may be only partly updated until a scan finishes.</div>`}
      <div class="bar"><i style="width:${Math.round((step - 1) / n * 100)}%"></i></div>
      <ol class="steps">${s.steps.map((x, i) => { const k = i + 1 < step ? "done" : i + 1 === step ? (s.running ? "on" : "bad") : "";
        return `<li class="${k}"><span class="m">${s.skipped[i + 1] ? "–" : k === "done" ? "✓" : k === "on" ? '<i class="spin"></i>' : k === "bad" ? "✕" : "○"}</span>
          <span><b>${esc(x.title)}</b><small>${esc(s.skipped[i + 1] || x.what)}${k === "on" && s.note ? ` Now: <code>${esc(s.note)}</code>` : ""}</small></span></li>`; }).join("")}</ol>
      <div class="why" style="margin-top:8px">Values are only read on this computer to recognise them. The scan doesn't save them or send them anywhere.</div>
      ${s.running ? "" : `<div class="row" style="margin-top:12px"><button data-do="hideScan" data-arg="${s.finished}">Close</button></div>`}</div>`;
    if (s.running) scanTimer = setTimeout(() => api("/api/scan").then(showScan).catch(() => {}), 1000);
    else if (scanHidden === s.finished) box.innerHTML = "";
  } else if (s.result && scanHidden !== s.finished) {
    const r = s.result;
    box.innerHTML = `<div class="card"><h2 role="status" class="ok">✓ Scan finished in ${clock(s.seconds)}</h2>
      <div class="why">Found <b>${many(r.keys, "key")}</b> in ${many(r.projects, "project")}. Checked ${many(r.repos, "GitHub repo")} and ${many(r.vercel, "Vercel project")}.</div>
      ${[...new Set(Object.values(s.skipped))].map(t => `<div class="why">${esc(t)}</div>`).join("")}
      <div class="why">${r.new.length ? `New: ${list(r.new)}. ` : ""}${r.gone.length ? `No longer found: ${list(r.gone)}. ` : ""}${!r.new.length && !r.gone.length ? "No keys added or removed since last time. " : ""}${r.new_leaks ? `<b style="color:var(--warn)">${r.new_leaks} new leak${r.new_leaks > 1 ? "s" : ""}: see Needs action.</b>` : "No new leaks."}</div>
      <h2 style="margin-top:16px">Where everything is stored</h2>${stored_where()}
      <div style="margin-top:12px"><button class="pri" data-do="hideScan" data-arg="${s.finished}">Got it</button></div></div>`;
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
      S = (await api("/api/recover", {code:$("#rc").value, new:$("#n1").value})).session;
      await enter(); toast("New master password set");
    } catch(x) { err.textContent = x.message; b.disabled = false; }
  };
}
async function showLock(){
  S = null; D = null; q = ""; clearTimeout(idle);
  document.body.classList.add("locked");
  $("#dlg").close(); $("#dlgForm").innerHTML = ""; $("#tabs").innerHTML = ""; $("#scan").innerHTML = ""; clearTimeout(scanTimer); $("#meta").textContent = "Locked"; $("#view").innerHTML = "";
  const {setup, recovery, demo, home} = await api("/api/state");
  const T = demo ? {title:"Try the demo", button:"Open the demo",
      text:`These are made-up projects with made-up keys. The demo password is <code>${esc(demo)}</code>, already filled in for you.`}
    : setup ? {title:"Welcome back", button:"Unlock",
      text:"Type the master password you made up when you first opened Key Map on this computer."}
    : {title:"First, make up a new password", button:"Create password and start",
      text:"You don't have one yet. Make one up now. You'll type it each time you open Key Map."};
  $("#view").innerHTML = `<form class="card lock" id="lockForm"><h2>${T.title}</h2><p class="why">${T.text}</p>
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
      S = (await api(setup ? "/api/unlock" : "/api/setup", {password:$("#pw").value})).session;
      await enter();
    } catch(x) { err.textContent = x.message; b.disabled = false; const p = $("#pw"); if (p) { p.value = ""; p.focus(); } }
  };
}
function toast(m){const t=$("#toast");t.textContent=m;t.classList.add("show");clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove("show"),2600)}
async function load(){ if (!S) return; const d = await api("/api/inventory"); if (!S) return; D = d; render(); showScan(D.scan); }

const stored = () => D.rows.filter(r => r.where.length);
const today = new Date().toISOString().slice(0,10);
const REVOKE = {"OpenAI key":"https://platform.openai.com/api-keys", "Anthropic key":"https://console.anthropic.com/settings/keys", "OpenRouter key":"https://openrouter.ai/settings/keys",
  "GitHub token":"https://github.com/settings/tokens", "AWS access key":"https://console.aws.amazon.com/iam/home#/security_credentials", "Google API key":"https://console.cloud.google.com/apis/credentials",
  "Stripe key":"https://dashboard.stripe.com/apikeys", "Resend key":"https://resend.com/api-keys", "Supabase JWT key":"https://supabase.com/dashboard", "Supabase secret key":"https://supabase.com/dashboard",
  "Twilio SID":"https://console.twilio.com"};
function advice(h){
  if (h.type === "env file committed") return "Change every key that was in this file. Deleting the file doesn't remove it from the history.";
  return (h.type === "Google API key" ? "Firebase web keys are public by design: restrict it to your domain. Any other Google key: replace it." : "Make a new key, then turn off this one at the provider. Deleting the code doesn't help, the history keeps it.")
    + (REVOKE[h.type] ? ` <a href="${REVOKE[h.type]}" target="_blank" rel="noopener noreferrer">Open the provider's page</a>` : "");
}
function alerts(){
  const a = [];
  for (const h of D.leaks) a.push(`<div class="leak"><div><b>Leak in a ${h.visibility === "public" ? "public" : h.visibility ? "private" : "local"} repo</b>: ${h.type === "env file committed" ? ".env file committed" : esc(h.type)} in <code>${esc(h.repo)}/${esc(h.file)}</code>
    <span class="muted">(commit ${esc(h.commit)})</span><div class="why">${advice(h)}</div></div><button data-do="leakDone" data-arg="${esc(h.id)}">Done…</button></div>`);
  for (const r of stored()) if (r.rotate_by && r.rotate_by <= today) a.push(`<b>Rotate now</b>: <code>${esc(r.name)}</code> in ${esc(r.project)} (due ${esc(r.rotate_by)})`);
  const fp = {};
  for (const r of stored()) if (r.fingerprint) (fp[r.fingerprint] ||= []).push(r);
  for (const g of Object.values(fp)) if (new Set(g.map(r=>r.project)).size > 1)
    a.push(`<b>Shared key</b>: same <code>${esc(g[0].name)}</code> value in ${g.map(r=>esc(r.project)).join(", ")}. Give each project its own key.`);
  for (const r of stored()) if (r.still_used === false) a.push(`<b>Unused</b>: <code>${esc(r.name)}</code> in ${esc(r.project)} is marked not used. Revoke it at ${esc(r.provider)}.`);
  return a;
}

function render(){
  const rows = stored();
  $("#meta").textContent = `Last scan ${D.last_scan || "never"}`;
  const T = {overview:"Overview", projects:"By project", providers:"Cost by provider", missing:"Code needs, not found"};
  $("#tabs").innerHTML = Object.entries(T).map(([k,v]) => `<button class="${k===tab?"on":""}" data-do="go" data-arg="${k}">${v}</button>`).join("");
  $("#view").innerHTML = ({overview, projects, providers, missing})[tab](rows);
}

function overview(rows){
  const projects = new Set(rows.map(r=>r.project)), provs = new Set(rows.map(r=>r.provider));
  const paid = [...provs].filter(p => rows.some(r=>r.provider===p && PAID.test(r.cost)));
  const monthly = Object.values(D.provider_monthly).reduce((a,b)=>a+(+b||0),0);
  const inVault = rows.filter(r=>r.in_vault).length;
  const al = alerts();
  if (!D.last_scan) return `<div class="card"><h2>Nothing scanned yet</h2><p class="why">Projects folder: <code>${esc(D.config.workspace || "not set")}</code></p>
    <button class="pri" data-do="${D.config.workspace ? "scan" : "settings"}">${D.config.workspace ? "Scan now" : "Choose folder"}</button></div>`;
  return `<div class="tiles">
    <div class="tile"><div class="n">${rows.length}</div><div class="l">keys in use</div></div>
    <div class="tile"><div class="n">${projects.size}</div><div class="l">projects</div></div>
    <div class="tile"><div class="n">${paid.length}</div><div class="l">paid providers</div></div>
    <div class="tile"><div class="n">${esc(D.config.currency)}${monthly.toFixed(2)}</div><div class="l">per month (your numbers)</div></div>
    <div class="tile ${inVault<rows.length?"warn":""}"><div class="n">${inVault}/${rows.length}</div><div class="l">saved in vault</div></div>
    <div class="tile ${al.length?"warn":""}"><div class="n">${al.length}</div><div class="l">need action</div></div>
  </div>
  <div class="card"><h2>Needs action</h2>${al.length ? al.map(x=>`<div class="alert">${x}</div>`).join("") : `<div class="ok">All clear.</div>`}</div>
  ${D.recovery ? "" : `<div class="card"><h2>Make a recovery code</h2><p class="why">Without it, a forgotten master password means the vault is lost for good.</p>
    <button class="pri" data-do="setRecovery">Make a code</button></div>`}
  <div class="card"><h2>How the vault works</h2><div class="why">Values are encrypted with your master password.
  The app locks itself after ${Math.round(D.idle_seconds/60)} minutes without use. Changing or deleting a saved value asks for the master password again.</div></div>
  <div class="card"><h2>Where everything is stored</h2>${stored_where()}</div>`;
}

// ---- what a key looks like ----
const fits = (rule, v) => !rule.re || new RegExp("^(?:" + rule.re + ")$").test(v);
const ruleFor = name => D.formats.find(f => new RegExp("^(?:" + f.name + ")$").test(name));
// Fixed text goes in <code>; descriptions such as "random" stay plain.
const FIXED = /[-_:/.]|^(AC|AP|SK|EAA|AIza|BSA|eyJ|AA)\b/;
const part = t => /^(no fixed|random|a number|anything|your|the |numbers)/.test(t) || !FIXED.test(t) ? esc(t)
  : esc(t).replace(/^(\S+)( or )?(\S+)?/, (m,a,o,b) => o && b ? `<code>${a}…</code> or <code>${b}…</code>` : `<code>${a}</code>` + m.slice(a.length));
function lookLine(name){
  const f = ruleFor(name); if (!f || f.start === "anything") return "";
  return `<div class="look">Starts: ${part(f.start)}<br>Ends: ${part(f.end)}</div>`;
}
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

function keyRow(r, showProject){
  const over = r.rotate_by && r.rotate_by <= today;
  const vault = r.in_vault
    ? `<span class="chip v">in vault</span>`
    : `<span class="chip nv">not in vault</span>`;
  const acts = r.in_vault
    ? `<button data-do="copyKey" data-arg="${esc(r.account)}">Copy</button> <button data-do="showKey" data-arg="${esc(r.account)}">Show</button>`
    : (r.local_file && r.local_has_value ? `<button data-do="importKey" data-arg="${esc(r.account)}">Import from .env</button> ` : "") + `<button data-do="saveKey" data-arg="${esc(r.account)}">Save value</button>`;
  return `<tr>
    ${showProject?`<td>${esc(r.project)}</td>`:""}
    <td><code>${esc(r.name)}</code><br><span class="chip">${esc(r.provider)}</span>${lookLine(r.name)}${r.still_used===false?'<span class="chip over">not used</span>':""}</td>
    <td data-l="Stored in">${r.where.map(w=>`<span class="chip">${esc(w.replace(/`/g,""))}</span>`).join("")}<br>${vault}</td>
    <td class="why" data-l="Why · cost">${esc(r.why)||'<span class="muted">add why…</span>'}<br><span class="chip">${esc(r.cost)}</span>${r.rotate_by?`<span class="chip ${over?"over":""}">rotate ${esc(r.rotate_by)}</span>`:""}</td>
    <td class="acts"><div>${acts} <button data-do="editNotes" data-arg="${esc(r.account)}">Edit</button></div></td></tr>`;
}

function projects(rows){
  const f = rows.filter(r => !q || (r.project+" "+r.name+" "+r.provider+" "+r.why).toLowerCase().includes(q.toLowerCase()));
  const by = {}; for (const r of f) (by[r.project] ||= []).push(r);
  return `<div class="tools"><input type="search" placeholder="Search key, project, provider…" value="${esc(q)}" aria-label="Search"></div>` +
    Object.entries(by).map(([p, rs]) => `<div class="proj">${esc(p)}</div><div class="card keys"><table>
      <tr><th style="width:32%">Key · what it looks like</th><th style="width:22%">Stored in</th><th>Why · cost</th><th style="width:20%"></th></tr>${rs.map(r=>keyRow(r,false)).join("")}</table></div>`).join("") ||
    `<p class="muted">No match.</p>`;
}

function providers(rows){
  const by = {}; for (const r of rows) (by[r.provider] ||= []).push(r);
  const list = Object.entries(by).sort((a,b) => (PAID.test(b[1][0].cost) - PAID.test(a[1][0].cost)) || a[0].localeCompare(b[0]));
  return `<div class="card"><h2>What costs money</h2><p class="why">Type what each provider bills you per month. The total shows on Overview.</p><table>
    <tr><th>Provider</th><th>Cost model</th><th>Projects</th><th>${esc(D.config.currency)} / month</th></tr>
    ${list.map(([p, rs]) => `<tr><td><b>${esc(p)}</b></td><td data-l="Cost model">${esc(rs[0].cost)}</td>
      <td data-l="Projects">${[...new Set(rs.map(r=>r.project))].map(x=>`<span class="chip">${esc(x)}</span>`).join("")}</td>
      <td data-l="${esc(D.config.currency)} / month"><input type="number" min="0" step="0.01" style="width:100px" value="${D.provider_monthly[p] ?? ""}" data-cost="${esc(p)}" aria-label="Cost of ${esc(p)} per month"></td></tr>`).join("")}
  </table></div>`;
}

function missing(){
  const m = D.rows.filter(r => !r.where.length && r.code_uses && r.provider !== "Other");
  const by = {}; for (const r of m) (by[r.project] ||= []).push(r);
  return `<div class="card"><h2>Code reads these, but no value was found locally, on GitHub or on Vercel</h2>
  <p class="why">Often fine: an optional feature, or the value lives somewhere not scanned (e.g. Render). Save the ones you use into the vault so you know where they are.</p>
  <table><tr><th style="width:22%">Project</th><th>Key · what it looks like</th><th style="width:16%"></th></tr>${Object.entries(by).map(([p, rs]) => rs.map(r =>
    `<tr><td>${esc(p)}</td><td><code>${esc(r.name)}</code> <span class="chip">${esc(r.provider)}</span>${r.in_vault?'<span class="chip v">in vault</span>':""}${lookLine(r.name)}</td>
     <td class="acts"><div>${r.in_vault?`<button data-do="editNotes" data-arg="${esc(r.account)}">Edit</button>`:`<button data-do="saveKey" data-arg="${esc(r.account)}">Save value</button>`}</div></td></tr>`).join("")).join("")}</table></div>`;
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
  dialog(`<h3 style="margin:0"><code>${esc(r.name)}</code> · ${esc(r.project)}</h3>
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
function leakDone(id){
  const h = D.leaks.find(x => x.id === id);
  dialog(`<h3 style="margin:0">Hide this leak?</h3><p class="why">${esc(h.type)} in <code>${esc(h.repo)}/${esc(h.file)}</code>. It stays in the git history; this only takes it off your list.</p>
    <label for="why">What did you do?</label><select id="why" name="reason"><option>Turned off at the provider</option><option>Not a real key</option><option>Public by design</option></select>`,
    async fd => { await api("/api/leak_done", {id, reason:fd.get("reason")}); toast("Hidden"); load(); }, false, "Hide");
}
function changePw(){
  dialog(`<h3 style="margin:0">Change master password</h3>${PW}
    <label>New master password (10 characters or more)</label><input name="new" type="password" minlength="10" autocomplete="off" required>
    <label>Type it again</label><input name="again" type="password" autocomplete="off" required>`,
    async fd => {
      if (fd.get("new") !== fd.get("again")) throw new Error("The two passwords don't match");
      S = (await api("/api/password", {password:fd.get("password"), new:fd.get("new")})).session; toast("Master password changed");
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
const go = t => { tab = t; render(); };
const closeDlg = () => { $("#dlg").close(); $("#dlgForm").innerHTML = ""; };
const DO = {openAdd, settings, lockNow, scan, go, hideScan, showLock, setRecovery, changePw, closeDlg, leakDone, copyKey, showKey, importKey, saveKey, editNotes, replaceKey, delKey};
addEventListener("click", e => { const b = e.target.closest?.("[data-do]"); if (b) DO[b.dataset.do](b.dataset.arg); });
addEventListener("input", e => { if (e.target.type === "search") { q = e.target.value; render(); const i = $("input[type=search]"); i.focus(); i.setSelectionRange(q.length, q.length); } });
addEventListener("change", e => { if (e.target.dataset.cost !== undefined) setCost(e.target.dataset.cost, e.target.value); });
showLock().catch(e => $("#view").innerHTML = `<p>${esc(e.message)}</p>`);
