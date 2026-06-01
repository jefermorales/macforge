// Mac Dev Setup — frontend (vanilla JS)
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

async function load() {
  const res = await fetch("/api/tools");
  const data = await res.json();
  TOOLS = data.tools;
  GROUPS = data.groups;
  render();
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

  const badge = el("span", "badge " + (t.installed ? "installed" : "missing"),
    t.installed ? "instalado" : "falta");
  card.appendChild(badge);

  const top = el("div", "tool-top");
  top.appendChild(el("div", "checkbox", "✓"));
  const meta = el("div");
  meta.appendChild(el("div", "tool-name", t.name));
  meta.appendChild(el("div", "tool-desc", t.description || ""));
  top.appendChild(meta);
  card.appendChild(top);

  // campos de entrada (si los pide, ej. git)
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
      if (inp.required && !(inputs[t.id] && inputs[t.id][inp.key])) {
        return `Falta "${inp.label}" en ${t.name}`;
      }
    }
  }
  return null;
}

function logLine(text, cls) {
  const log = $("#log");
  const span = el("span", cls || null, escapeHtml(text) + "\n");
  log.appendChild(span);
  log.scrollTop = log.scrollHeight;
}
function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

async function run() {
  const inputs = collectInputs();
  const err = validate(inputs);
  if (err) { alert("⚠ " + err); return; }

  $("#console").classList.remove("hidden");
  $("#log").innerHTML = "";
  $("#bar").style.width = "0%";
  $("#runBtn").disabled = true;
  const sel = [...selected];

  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selected: sel, inputs }),
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneCount = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      handleEvent(JSON.parse(line), () => doneCount++);
    }
  }
  $("#stepLabel").textContent = "✓ Terminado";
  $("#runBtn").disabled = false;
  refreshStatuses();
}

function handleEvent(ev, onResult) {
  if (ev.type === "step") {
    $("#stepLabel").textContent = `(${ev.i}/${ev.total}) ${ev.name}`;
    $("#bar").style.width = Math.round(((ev.i - 1) / ev.total) * 100) + "%";
    logLine(`\n▸ ${ev.name}`, "step");
  } else if (ev.type === "log") {
    const cls = ev.line.startsWith("$ ") ? "cmd" : null;
    logLine(ev.line, cls);
  } else if (ev.type === "result") {
    logLine(ev.ok ? "  ✓ Listo" : "  ✗ Falló (revisa el log arriba)", ev.ok ? "ok" : "err");
  } else if (ev.type === "done") {
    $("#bar").style.width = "100%";
  }
}

async function refreshStatuses() {
  const res = await fetch("/api/tools");
  const data = await res.json();
  TOOLS = data.tools;
  document.querySelectorAll(".tool").forEach((card) => {
    const t = TOOLS.find((x) => x.id === card.dataset.id);
    if (!t) return;
    const badge = card.querySelector(".badge");
    badge.className = "badge " + (t.installed ? "installed" : "missing");
    badge.textContent = t.installed ? "instalado" : "falta";
  });
}

// acciones de cabecera / barra lateral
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
  await fetch("/api/quit");
  document.body.innerHTML = "<div style='padding:60px;text-align:center;color:#9aa3b2'>Servidor cerrado. Puedes cerrar esta pestaña.</div>";
});

load();
