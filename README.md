# 🔨 MacForge

App ligera para **forjar una Mac de desarrollo en minutos**, con una interfaz visual.
Eliges las herramientas que quieres (Homebrew, Git, Node, Oh My Zsh, fzf, ranger, VS Code…),
rellenas tus datos donde haga falta (ej. tu nombre y email de Git) y el instalador
hace todo por detrás, mostrándote el progreso en vivo.

> Sin dependencias raras: solo usa **bash** + **Python 3** (que vienen / se instalan con
> las Command Line Tools de macOS). La interfaz es una página web local.

## ▶️ Cómo usarla

1. Descarga este repositorio (botón verde **Code → Download ZIP**, o `git clone`).
2. Abre la carpeta y haz **doble clic en `setup.command`**.
   - La **primera vez**, como viene de internet, macOS puede decir *"no se puede verificar el desarrollador"*:
     haz **clic derecho → Abrir** una sola vez.
3. Se abrirá una página en tu navegador. Marca lo que quieras instalar, escribe tus datos
   y pulsa **Instalar**.
4. Para el login de GitHub, usa el botón **🔐 Login de GitHub**: abre una Terminal segura
   con `gh auth login` (nunca escribes tokens en la app).

También puedes abrirlo con **doble clic en `MacForge.app`** (ícono incluido).

### Reabrir más tarde
Solo vuelve a hacer **doble clic en `setup.command`** (o en `MacForge.app`). Detecta lo
que ya está instalado y abre la misma interfaz.

### Si lo descargaste como ZIP
GitHub a veces quita el permiso de ejecución al descomprimir. Si al hacer doble clic no abre,
ejecuta una vez en la Terminal (dentro de la carpeta):
```bash
chmod +x setup.command installer.py MacForge.app/Contents/MacOS/MacForge
```
(Con `git clone` esto no hace falta.)

## ➕ Agregar o quitar herramientas (100% configurable)

Todo vive en **`tools.json`**. Para agregar una herramienta, copia un bloque y edita:

```json
{
  "id": "htop",
  "name": "htop",
  "group": "cli",
  "description": "Monitor de procesos interactivo.",
  "check": "command -v htop",          // retorna 0 si YA está instalado
  "install": "brew install htop"        // cómo instalarlo
}
```

¿Necesita datos del usuario? Agrega `inputs` y `config` (como hace `git`):

```json
"inputs": [
  { "key": "name", "label": "Tu nombre", "placeholder": "Juan", "required": true }
],
"config": [ "git config --global user.name {name}" ]
```

Placeholders disponibles en `install`/`config`: `{REPO}` (carpeta del proyecto) y `{clave}` de cada input.
Los valores se insertan de forma **segura** (shell-quoted).

## 📂 Estructura

```
macforge/
├── setup.command     # doble clic para abrir (bootstrap en bash)
├── installer.py      # backend (Python solo-stdlib): detecta, instala, configura
├── tools.json        # ← lista de herramientas (edita aquí)
└── ui/               # interfaz web (HTML/CSS/JS)
```

> ¿Quieres que también instale TUS dotfiles (.zshrc, tema, etc.)? Mantenlos en un
> repo aparte y agrega una herramienta a `tools.json` que los clone/copie. Así el
> instalador queda genérico y tu configuración personal vive separada.

## ⚙️ Configuraciones

Botón **⚙ Configuración** (arriba a la derecha). Incluye:

- **🔴 Cierre y procesos**
  - **Cerrar todo al salir** *(ON por defecto)* — al cerrar la pestaña/ventana, mata el servidor y **libera el puerto**. No queda nada en background.
  - **Cerrar la ventana de Terminal al salir** — cierra también la ventana de arranque.
  - **Auto-apagar al terminar la instalación**.
  - **🧨 Matar procesos de MacForge anteriores** (botón de pánico).
- **🎨 Interfaz** — tema (auto/oscuro/claro), ocultar ya instaladas, confirmar antes de instalar.
- **📦 Instalación** — mostrar/ocultar log técnico, actualizar `tools.json` (git pull).

### 🛡️ Cómo garantiza que NO queda nada corriendo
La página manda un "latido" cada 2s. Si cierras (o se cae el navegador), los latidos se
cortan y un *watchdog* apaga el servidor solo en ≤7s; además, al cerrar la pestaña se envía
una señal instantánea de apagado. Resultado: **ni proceso, ni puerto, ni servidor**.
(Quien quiera dejarlo en background puede desactivar "Cerrar todo al salir".)

## 🔐 Seguridad y privacidad

- **No se guardan contraseñas ni tokens.** El login de GitHub usa `gh auth login` (oficial).
- El servidor solo escucha en `127.0.0.1` (tu propia máquina).
- El instalador es **genérico**: no incluye configuración ni datos personales de nadie.
