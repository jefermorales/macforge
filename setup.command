#!/bin/bash
# ─────────────────────────────────────────────────────────────
# MacForge — lanzador (doble clic para abrir).
# Asegura lo MINIMO (Command Line Tools, Python, Homebrew) y luego
# abre la interfaz web donde eliges e instalas todo lo demas.
# ─────────────────────────────────────────────────────────────
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

bold() { printf "\033[1m%s\033[0m\n" "$1"; }
ok()   { printf "  \033[32m✓\033[0m %s\n" "$1"; }
info() { printf "  \033[34mi\033[0m %s\n" "$1"; }
warn() { printf "  \033[33m!\033[0m %s\n" "$1"; }

clear
bold "🔨  MacForge"
echo "    Preparando lo mínimo para abrir la app..."
echo

# 1) Command Line Tools (trae git y python3)
if ! xcode-select -p >/dev/null 2>&1; then
  warn "Faltan las Command Line Tools de Xcode. Abriendo el instalador..."
  xcode-select --install 2>/dev/null || true
  echo
  warn "Acepta la ventana de instalación. Cuando TERMINE, vuelve a abrir este archivo."
  echo "Pulsa una tecla para cerrar..."; read -r -n 1
  exit 0
fi
ok "Command Line Tools"

# 2) Python 3
if ! command -v python3 >/dev/null 2>&1; then
  warn "No se encontró Python 3. Instálalo (o las Command Line Tools) y reintenta."
  echo "Pulsa una tecla para cerrar..."; read -r -n 1
  exit 1
fi
ok "Python 3 ($(python3 --version 2>&1 | awk '{print $2}'))"

# 3) Homebrew (opcional pero recomendado; aquí SÍ puede pedir tu contraseña)
if ! command -v brew >/dev/null 2>&1; then
  warn "Homebrew no está instalado."
  printf "  ¿Instalarlo ahora? (necesario para muchas herramientas) [s/N] "
  read -r resp
  if [[ "$resp" =~ ^[sS]$ ]]; then
    NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    # cargar brew en esta sesión
    [ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)"
    [ -x /usr/local/bin/brew ] && eval "$(/usr/local/bin/brew shellenv)"
  else
    info "Continuamos sin Homebrew (podrás instalarlo luego desde la app)."
  fi
else
  ok "Homebrew ($(brew --version 2>/dev/null | head -1 | awk '{print $2}'))"
fi

echo
bold "Abriendo la interfaz en tu navegador..."
echo
exec python3 "$DIR/installer.py"
