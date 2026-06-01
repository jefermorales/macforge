#!/usr/bin/env python3
"""
MacForge — backend (solo stdlib, sin dependencias).

Sirve la UI web y expone una mini API:
   GET  /api/tools      -> herramientas + si ya estan instaladas
   POST /api/run        -> instala/configura lo seleccionado (progreso en vivo, NDJSON)
   GET  /api/gh-login   -> abre Terminal con 'gh auth login' (login seguro)
   GET  /api/ping       -> "latido" del navegador (mantiene vivo el servidor)
   POST /api/config     -> ajustes de cierre (watchdog / cerrar terminal)
   GET  /api/panic      -> mata procesos de MacForge anteriores
   GET  /api/update     -> git pull (actualiza tools.json)
   GET|POST /api/quit   -> apaga TODO (proceso + puerto)

Cierre a prueba de balas: si el navegador deja de mandar "latidos" (cerraste la
pestaña/ventana), el watchdog apaga el servidor solo y libera el puerto. Nada queda
en background. (Se puede desactivar desde Configuraciones.)
"""
import http.server
import socketserver
import socket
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

ENV = dict(os.environ)
ENV["PATH"] = ":".join([
    "/opt/homebrew/bin", "/opt/homebrew/sbin",
    "/usr/local/bin",
    ENV.get("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"),
])
ENV.setdefault("HOME", os.path.expanduser("~"))

# Estado del servidor (cierre a prueba de balas)
STATE = {
    "last_ping": time.time(),
    "armed": False,          # el watchdog solo actua tras el primer latido
    "watchdog": True,        # apagar si se cortan los latidos (= "cerrar todo al salir")
    "close_terminal": True,  # cerrar la ventana de Terminal al salir
    "timeout": 7,            # segundos sin latido antes de autoapagar
}


def load_tools():
    with open(TOOLS_FILE, encoding="utf-8") as f:
        return json.load(f)


def is_installed(tool):
    chk = tool.get("check")
    if not chk:
        return False
    try:
        r = subprocess.run(chk, shell=True, env=ENV,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
        return r.returncode == 0
    except Exception:
        return False


def subst(cmd, inputs):
    if cmd is None:
        return None
    out = cmd.replace("{REPO}", shlex.quote(REPO))
    for k, v in (inputs or {}).items():
        out = out.replace("{" + k + "}", shlex.quote(str(v)))
    return out


def stream_cmd(cmd, emit):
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


# ───────────────── cierre total ─────────────────

def close_own_terminal():
    """Cierra la ventana de Terminal cuyo tty es el nuestro (best-effort)."""
    tty = None
    for fd in (0, 1, 2):
        try:
            tty = os.ttyname(fd)
            break
        except Exception:
            continue
    if not tty:
        return
    asc = (
        'delay 0.4\n'
        'tell application "Terminal"\n'
        '  repeat with w in windows\n'
        '    repeat with t in tabs of w\n'
        '      try\n'
        '        if tty of t is "%s" then close w saving no\n'
        '      end try\n'
        '    end repeat\n'
        '  end repeat\n'
        'end tell' % tty
    )
    try:
        subprocess.Popen(["osascript", "-e", asc], env=ENV,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def do_shutdown():
    if STATE.get("close_terminal"):
        close_own_terminal()
    time.sleep(0.15)
    os._exit(0)


def kill_other_macforge():
    """Mata otros procesos installer.py (sesiones anteriores), no a este."""
    me = os.getpid()
    killed = 0
    try:
        out = subprocess.check_output(["pgrep", "-f", "installer.py"], text=True)
        for pid in out.split():
            try:
                pid = int(pid)
                if pid != me:
                    os.kill(pid, 9)
                    killed += 1
            except Exception:
                pass
    except Exception:
        pass
    return killed


def watchdog_loop():
    while True:
        time.sleep(2)
        if STATE["armed"] and STATE["watchdog"]:
            if time.time() - STATE["last_ping"] > STATE["timeout"]:
                do_shutdown()


# ───────────────── servidor HTTP ─────────────────

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False)
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _serve_file(self, path):
        full = os.path.normpath(os.path.join(UI_DIR, path.lstrip("/")))
        if not full.startswith(UI_DIR) or not os.path.isfile(full):
            return self._send(404, {"error": "no encontrado"})
        ext = os.path.splitext(full)[1].lower()
        ctype = {".html": "text/html; charset=utf-8",
                 ".css": "text/css; charset=utf-8",
                 ".js": "application/javascript; charset=utf-8",
                 ".svg": "image/svg+xml"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", ""):
            return self._serve_file("index.html")
        if path == "/api/tools":
            data = load_tools()
            for t in data["tools"]:
                t["installed"] = is_installed(t)
            return self._send(200, data)
        if path == "/api/ping":
            STATE["last_ping"] = time.time()
            STATE["armed"] = True
            return self._send(200, {"ok": True})
        if path == "/api/gh-login":
            return self._gh_login()
        if path == "/api/panic":
            n = kill_other_macforge()
            return self._send(200, {"ok": True, "killed": n})
        if path == "/api/update":
            cmd = "git -C %s pull --ff-only 2>&1" % shlex.quote(REPO)
            r = subprocess.run(cmd, shell=True, env=ENV, capture_output=True, text=True)
            return self._send(200, {"ok": r.returncode == 0, "output": (r.stdout or "") + (r.stderr or "")})
        if path == "/api/quit":
            self._send(200, {"ok": True})
            threading.Thread(target=do_shutdown, daemon=True).start()
            return
        return self._serve_file(path)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/run":
            return self._run()
        if path == "/api/config":
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or "{}")
            if "watchdog" in body:
                STATE["watchdog"] = bool(body["watchdog"])
            if "close_terminal" in body:
                STATE["close_terminal"] = bool(body["close_terminal"])
            return self._send(200, {"ok": True, "state": {
                "watchdog": STATE["watchdog"], "close_terminal": STATE["close_terminal"]}})
        if path == "/api/quit":   # sendBeacon llega como POST
            self._send(200, {"ok": True})
            threading.Thread(target=do_shutdown, daemon=True).start()
            return
        return self._send(404, {"error": "no encontrado"})

    def _gh_login(self):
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
            emit({"type": "step", "tool": tid, "name": tool["name"], "i": i, "total": total})
            ok = True
            inputs = all_inputs.get(tid, {})
            if tool.get("install") and not is_installed(tool):
                ok = (stream_cmd(subst(tool["install"], inputs), emit) == 0)
            elif tool.get("install"):
                emit({"type": "log", "line": "Ya estaba instalado, no se reinstala."})
            if ok and tool.get("config"):
                for c in tool["config"]:
                    if stream_cmd(subst(c, inputs), emit) != 0:
                        ok = False
                        break
            emit({"type": "result", "tool": tid, "ok": ok})
        emit({"type": "done"})


def main():
    if not os.path.isdir(UI_DIR):
        print("No encuentro la carpeta ui/.", file=sys.stderr)
        sys.exit(1)

    port = 8765
    for p in range(8765, 8780):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p)); port = p; break
            except OSError:
                continue

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", port), Handler)
    url = "http://localhost:%d/" % port
    threading.Thread(target=watchdog_loop, daemon=True).start()
    print("\n  🔨 MacForge corriendo en %s" % url)
    print("  (Al cerrar la pestaña del navegador, todo se apaga solo.)\n")
    threading.Thread(target=lambda: (time.sleep(0.8), webbrowser.open(url)), daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        os._exit(0)


if __name__ == "__main__":
    main()
