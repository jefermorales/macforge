// MacForge — frontend (vanilla JS)
let TOOLS = [];
let GROUPS = [];
const selected = new Set();

const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};

// ───────────── Configuraciones (localStorage, sin archivos en disco) ─────────────
const DEFAULTS = {
  closeOnExit: true,     // al cerrar -> matar servidor + puerto (watchdog)
  closeTerminal: true,   // cerrar la ventana de Terminal al salir
  autoQuitDone: false,   // apagar al terminar la instalacion
  theme: "auto",         // auto | dark | light
  hideInstalled: false,
  confirmInstall: false,
  verbose: true,
};
let settings = loadSettings();

function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("macforge_settings") || "{}") }; }
  catch { return { ...DEFAULTS }; }
}
function saveSettings() {
  localStorage.setItem("macforge_settings", JSON.stringify(settings));
  applySettings();
  syncServerConfig();
}
function applySettings() {
  // tema
  let dark = settings.theme === "dark";
  if (settings.theme === "auto") dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.body.classList.toggle("light", !dark);
  // ocultar instaladas
  document.querySelectorAll(".tool").forEach((card) => {
    const t = TOOLS.find((x) => x.id === card.dataset.id);
    card.classList.toggle("hide", settings.hideInstalled && t && t.installed && !selected.has(card.dataset.id));
  });
}
// avisa al servidor cómo comportarse al cerrar
function syncServerConfig() {
  fetch("/api/config", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ watchdog: settings.closeOnExit, close_terminal: settings.closeTerminal }),
  }).catch(() => {});
}

// ───────────── Latido + cierre a prueba de balas ─────────────
setInterval(() => { fetch("/api/ping").catch(() => {}); }, 2000);
fetch("/api/ping").catch(() => {});

function onClose() {
  if (settings.closeOnExit && navigator.sendBeacon) {
    navigator.sendBeacon("/api/quit");
  }
}
window.addEventListener("pagehide", onClose);
window.addEventListener("beforeunload", onClose);

// ───────────── Carga de herramientas ─────────────
async function load() {
  const res = await fetch("/api/tools");
  const data = await res.json();
  TOOLS = data.tools;
  GROUPS = data.groups;
  render();
  applySettings();
  syncServerConfig();
}

function render() {
  const cont = $("#tools");
  cont.innerHTML = "";
  for (const g of GROUPS) {
    const tools = TOOLS.filter((t) => t.group === g.id);
    if (!tools.length) continue;
    const groupEl = el("div", "group");
    groupEl.appendChild(el("h2", null, `${g.icon || ""} ${g.name}`));
    const grid = el("div", "group-grid");
    for (const t of tools) grid.appendChild(toolCard(t));
    groupEl.appendChild(grid);
    cont.appendChild(groupEl);
  }
  updateSummary();
}

function toolCard(t) {
  const card = el("div", "tool" + (t.installed ? " installed" : ""));
  card.dataset.id = t.id;
  card.appendChild(el("span", "badge " + (t.installed ? "installed" : "missing"),
    t.installed ? "instalado" : "falta"));
  const top = el("div", "tool-top");
  top.appendChild(el("div", "checkbox", "✓"));
  const meta = el("div");
  meta.appendChild(el("div", "tool-name", t.name));
  meta.appendChild(el("div", "tool-desc", t.description || ""));
  top.appendChild(meta);
  card.appendChild(top);

  if (t.inputs && t.inputs.length) {
    const box = el("div", "inputs");
    for (const inp of t.inputs) {
      const field = el("div", "field");
      field.appendChild(el("label", null, inp.label + (inp.required ? " *" : "")));
      const input = el("input");
      input.type = "text";
      input.placeholder = inp.placeholder || "";
      input.dataset.key = inp.key;
      input.dataset.tool = t.id;
      input.addEventListener("click", (e) => e.stopPropagation());
      field.appendChild(input);
      box.appendChild(field);
    }
    card.appendChild(box);
  }
  card.addEventListener("click", () => toggle(t.id, card));
  return card;
}

function toggle(id, card) {
  if (selected.has(id)) { selected.delete(id); card.classList.remove("sel"); }
  else { selected.add(id); card.classList.add("sel"); }
  updateSummary();
  applySettings();
}

function updateSummary() {
  $("#countSel").textContent = selected.size;
  $("#runBtn").disabled = selected.size === 0;
}

function collectInputs() {
  const inputs = {};
  document.querySelectorAll(".tool.sel input[data-key]").forEach((i) => {
    inputs[i.dataset.tool] = inputs[i.dataset.tool] || {};
    inputs[i.dataset.tool][i.dataset.key] = i.value.trim();
  });
  return inputs;
}
function validate(inputs) {
  for (const t of TOOLS) {
    if (!selected.has(t.id) || !t.inputs) continue;
    for (const inp of t.inputs) {
      if (inp.required && !(inputs[t.id] && inputs[t.id][inp.key]))
        return `Falta "${inp.label}" en ${t.name}`;
    }
  }
  return null;
}

function logLine(text, cls) {
  const log = $("#log");
  log.appendChild(el("span", cls || null, escapeHtml(text) + "\n"));
  log.scrollTop = log.scrollHeight;
}
function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

// ───────────── Instalación ─────────────
async function run() {
  const inputs = collectInputs();
  const err = validate(inputs);
  if (err) { alert("⚠ " + err); return; }
  if (settings.confirmInstall &&
      !confirm(`¿Instalar/configurar ${selected.size} herramienta(s)?`)) return;

  $("#console").classList.remove("hidden");
  $("#log").innerHTML = "";
  $("#bar").style.width = "0%";
  $("#runBtn").disabled = true;
  const sel = [...selected];

  const res = await fetch("/api/run", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selected: sel, inputs }),
  });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) handleEvent(JSON.parse(line));
    }
  }
  $("#stepLabel").textContent = "✓ Terminado";
  $("#runBtn").disabled = false;
  await refreshStatuses();
  if (settings.autoQuitDone) {
    logLine("\nAuto-apagado activado: cerrando…", "step");
    setTimeout(() => fetch("/api/quit").catch(() => {}), 1200);
  }
}

function handleEvent(ev) {
  if (ev.type === "step") {
    $("#stepLabel").textContent = `(${ev.i}/${ev.total}) ${ev.name}`;
    $("#bar").style.width = Math.round(((ev.i - 1) / ev.total) * 100) + "%";
    logLine(`\n▸ ${ev.name}`, "step");
  } else if (ev.type === "log") {
    if (!settings.verbose && ev.line.startsWith("$ ")) return; // ocultar comandos si no verbose
    logLine(ev.line, ev.line.startsWith("$ ") ? "cmd" : null);
  } else if (ev.type === "result") {
    logLine(ev.ok ? "  ✓ Listo" : "  ✗ Falló (revisa el log)", ev.ok ? "ok" : "err");
  } else if (ev.type === "done") {
    $("#bar").style.width = "100%";
  }
}

async function refreshStatuses() {
  const data = await (await fetch("/api/tools")).json();
  TOOLS = data.tools;
  document.querySelectorAll(".tool").forEach((card) => {
    const t = TOOLS.find((x) => x.id === card.dataset.id);
    if (!t) return;
    const badge = card.querySelector(".badge");
    badge.className = "badge " + (t.installed ? "installed" : "missing");
    badge.textContent = t.installed ? "instalado" : "falta";
    card.classList.toggle("installed", t.installed);
  });
  applySettings();
}

// ───────────── Acciones de cabecera / barra lateral ─────────────
$("#runBtn").addEventListener("click", run);
$("#ghBtn").addEventListener("click", async () => {
  await fetch("/api/gh-login");
  alert("Se abrió una Terminal para el login de GitHub. Sigue los pasos ahí.");
});
$("#selectAll").addEventListener("click", () => {
  document.querySelectorAll(".tool").forEach((card) => {
    const t = TOOLS.find((x) => x.id === card.dataset.id);
    if (t && !t.installed && !selected.has(t.id)) toggle(t.id, card);
  });
});
$("#clearAll").addEventListener("click", () => {
  [...selected].forEach((id) => {
    const card = document.querySelector(`.tool[data-id="${id}"]`);
    if (card) toggle(id, card);
  });
});
$("#quitBtn").addEventListener("click", async () => {
  await fetch("/api/quit").catch(() => {});
  document.body.innerHTML = "<div style='padding:60px;text-align:center;color:#9aa3b2'>MacForge cerrado. Puedes cerrar esta pestaña.</div>";
});

// ───────────── Panel de Configuraciones ─────────────
const overlay = $("#overlay");
function openSettings() {
  // reflejar valores actuales
  $("#set-closeOnExit").checked = settings.closeOnExit;
  $("#set-closeTerminal").checked = settings.closeTerminal;
  $("#set-autoQuitDone").checked = settings.autoQuitDone;
  $("#set-hideInstalled").checked = settings.hideInstalled;
  $("#set-confirmInstall").checked = settings.confirmInstall;
  $("#set-verbose").checked = settings.verbose;
  $("#set-theme").value = settings.theme;
  overlay.classList.remove("hidden");
}
function closeSettings() { overlay.classList.add("hidden"); }

$("#settingsBtn").addEventListener("click", openSettings);
$("#closeSettings").addEventListener("click", closeSettings);
overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSettings(); });

const bind = (id, key) => $(id).addEventListener("change", (e) => {
  settings[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  saveSettings();
});
bind("#set-closeOnExit", "closeOnExit");
bind("#set-closeTerminal", "closeTerminal");
bind("#set-autoQuitDone", "autoQuitDone");
bind("#set-hideInstalled", "hideInstalled");
bind("#set-confirmInstall", "confirmInstall");
bind("#set-verbose", "verbose");
bind("#set-theme", "theme");

$("#panicBtn").addEventListener("click", async () => {
  const r = await (await fetch("/api/panic")).json();
  alert(r.killed ? `🧨 Maté ${r.killed} proceso(s) de MacForge anteriores.` : "No había procesos anteriores. Todo limpio ✓");
});
$("#updateBtn").addEventListener("click", async () => {
  $("#updateMsg").textContent = "Actualizando…";
  const r = await (await fetch("/api/update")).json();
  $("#updateMsg").textContent = (r.ok ? "✓ " : "⚠ ") + (r.output || "").trim().split("\n").slice(-3).join("\n");
  if (r.ok) await load();
});

// reaccionar a cambios del tema del sistema cuando está en "auto"
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (settings.theme === "auto") applySettings();
});

applySettings();
load();
