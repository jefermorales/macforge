#!/usr/bin/env python3
"""
MacForge — backend (solo stdlib, sin dependencias).

Qué hace:
  1. Sirve la interfaz web (carpeta ui/) en un puerto local.
  2. Expone una mini API:
       GET  /api/tools      -> lista de herramientas + si ya estan instaladas
       POST /api/run        -> instala/configura lo seleccionado (progreso en vivo, NDJSON)
       GET  /api/gh-login   -> abre Terminal con 'gh auth login' (login seguro)
       GET  /api/quit       -> apaga el servidor
  3. Abre el navegador automaticamente.

Se ejecuta con:  python3 installer.py   (normalmente lo lanza setup.command)
"""
import http.server
import socketserver
import json
import os
import sys
import shlex
import subprocess
import threading
import webbrowser
import time
from urllib.parse import urlparse

REPO = os.path.dirname(os.path.abspath(__file__))
UI_DIR = os.path.join(REPO, "ui")
TOOLS_FILE = os.path.join(REPO, "tools.json")
PORT = 8765

# Entorno para los subprocesos: nos aseguramos de que brew/node esten en el PATH.
ENV = dict(os.environ)
ENV["PATH"] = ":".join([
    "/opt/homebrew/bin", "/opt/homebrew/sbin",
    "/usr/local/bin",
    ENV.get("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"),
])
ENV.setdefault("HOME", os.path.expanduser("~"))


def load_tools():
    with open(TOOLS_FILE, encoding="utf-8") as f:
        return json.load(f)


def is_installed(tool):
    """Corre el 'check' del tool; True si retorna codigo 0."""
    chk = tool.get("check")
    if not chk:
        return False
    try:
        r = subprocess.run(chk, shell=True, env=ENV,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           timeout=15)
        return r.returncode == 0
    except Exception:
        return False


def subst(cmd, inputs):
    """Reemplaza {REPO} y {clave} de forma SEGURA (shell-quoted) en un comando."""
    if cmd is None:
        return None
    out = cmd.replace("{REPO}", shlex.quote(REPO))
    for k, v in (inputs or {}).items():
        out = out.replace("{" + k + "}", shlex.quote(str(v)))
    return out


def stream_cmd(cmd, emit):
    """Ejecuta un comando y manda cada linea de salida a emit(). Devuelve el returncode."""
    emit({"type": "log", "line": "$ " + cmd})
    try:
        p = subprocess.Popen(cmd, shell=True, env=ENV, cwd=ENV["HOME"],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, bufsize=1)
    except Exception as e:
        emit({"type": "log", "line": "ERROR al lanzar: %s" % e})
        return 1
    for line in iter(p.stdout.readline, ""):
        emit({"type": "log", "line": line.rstrip("\n")})
    p.stdout.close()
    return p.wait()


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"  # cierre por respuesta -> streaming simple y robusto

    def log_message(self, *a):
        pass  # silencioso

    # ---------- helpers ----------
    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _serve_file(self, path):
        # seguridad: solo dentro de ui/
        full = os.path.normpath(os.path.join(UI_DIR, path.lstrip("/")))
        if not full.startswith(UI_DIR) or not os.path.isfile(full):
            self._send(404, {"error": "no encontrado"})
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = {".html": "text/html; charset=utf-8",
                 ".css": "text/css; charset=utf-8",
                 ".js": "application/javascript; charset=utf-8",
                 ".svg": "image/svg+xml"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)

    # ---------- GET ----------
    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/" or path == "":
            return self._serve_file("index.html")
        if path == "/api/tools":
            data = load_tools()
            for t in data["tools"]:
                t["installed"] = is_installed(t)
            return self._send(200, data)
        if path == "/api/gh-login":
            return self._gh_login()
        if path == "/api/quit":
            self._send(200, {"ok": True})
            threading.Thread(target=lambda: (time.sleep(0.4), os._exit(0))).start()
            return
        return self._serve_file(path)

    # ---------- POST ----------
    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/run":
            return self._run()
        self._send(404, {"error": "no encontrado"})

    def _gh_login(self):
        """Abre una Terminal real para el login seguro de GitHub (interactivo)."""
        asc = 'tell application "Terminal" to do script "gh auth login --git-protocol https --web"'
        try:
            subprocess.Popen(["osascript", "-e", 'tell application "Terminal" to activate',
                             "-e", asc], env=ENV)
            self._send(200, {"ok": True})
        except Exception as e:
            self._send(500, {"ok": False, "error": str(e)})

    def _run(self):
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or "{}")
        selected = body.get("selected", [])
        all_inputs = body.get("inputs", {})

        tools = {t["id"]: t for t in load_tools()["tools"]}

        # respuesta en streaming (NDJSON: un objeto JSON por linea)
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.end_headers()

        def emit(obj):
            try:
                self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
                self.wfile.flush()
            except Exception:
                pass

        total = len(selected)
        for i, tid in enumerate(selected, 1):
            tool = tools.get(tid)
            if not tool:
                continue
            emit({"type": "step", "tool": tid, "name": tool["name"],
                  "i": i, "total": total})
            ok = True
            inputs = all_inputs.get(tid, {})

            # 1) instalar (si hace falta y no esta ya instalado)
            if tool.get("install") and not is_installed(tool):
                rc = stream_cmd(subst(tool["install"], inputs), emit)
                ok = (rc == 0)
            elif tool.get("install"):
                emit({"type": "log", "line": "Ya estaba instalado, no se reinstala."})

            # 2) configurar (ej. git user.name/email) — siempre que haya config
            if ok and tool.get("config"):
                for c in tool["config"]:
                    rc = stream_cmd(subst(c, inputs), emit)
                    if rc != 0:
                        ok = False
                        break

            emit({"type": "result", "tool": tid, "ok": ok})

        emit({"type": "done"})


def main():
    if not os.path.isdir(UI_DIR):
        print("No encuentro la carpeta ui/. Ejecuta desde el proyecto.", file=sys.stderr)
        sys.exit(1)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", PORT), Handler)
    url = "http://localhost:%d/" % PORT
    print("\n  MacForge corriendo en %s" % url)
    print("  (Cierra esta ventana de Terminal o pulsa Ctrl-C para salir)\n")
    threading.Thread(target=lambda: (time.sleep(0.8), webbrowser.open(url)),
                     daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Hasta luego!")
        httpd.shutdown()


if __name__ == "__main__":
    main()
