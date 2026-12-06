import { SHELF_HEADER_HEIGHT } from "../shared/shelf";

/** Self-contained HTML/CSS/JS for the native Shelf card chrome and header bar. */
export function buildShelfChromeHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https: chrome-extension:;" />
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9;
    --bg-header: rgba(255, 255, 255, 0.72);
    --fg: #14171a;
    --fg-muted: #5b6570;
    --border: rgba(15, 23, 42, 0.12);
    --hover: rgba(15, 23, 42, 0.07);
    --active: rgba(37, 99, 235, 0.14);
    --active-fg: #1d4ed8;
  }
  body.is-dark {
    --bg: #181c22;
    --bg-header: rgba(28, 32, 39, 0.85);
    --fg: #eef2f6;
    --fg-muted: #98a2b3;
    --border: rgba(255, 255, 255, 0.12);
    --hover: rgba(255, 255, 255, 0.09);
    --active: rgba(96, 165, 250, 0.2);
    --active-fg: #93c5fd;
  }
  * {
    box-sizing: border-box;
    user-select: none;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--fg);
    font: 500 12.5px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  }
  .shelf-shell {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--border);
  }
  body.is-floating .shelf-shell {
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .resize-handle {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    z-index: 10;
  }
  .resize-handle:hover,
  .resize-handle.is-dragging {
    background: rgba(59, 130, 246, 0.35);
  }
  .shelf-header {
    height: ${SHELF_HEADER_HEIGHT}px;
    flex: 0 0 ${SHELF_HEADER_HEIGHT}px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 0 12px;
    background: var(--bg-header);
    border-bottom: 1px solid var(--border);
  }
  .panel-icon {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    flex: 0 0 16px;
    object-fit: contain;
    display: none;
  }
  .panel-icon.is-visible {
    display: block;
  }
  .panel-title {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 0 0 auto;
  }
  button.icon-btn {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    width: 26px;
    height: 26px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
    transition: background-color 120ms ease, color 120ms ease;
  }
  button.icon-btn:hover {
    background: var(--hover);
    color: var(--fg);
  }
  button.icon-btn.is-active {
    background: var(--active);
    color: var(--active-fg);
  }
  button.icon-btn svg {
    width: 14px;
    height: 14px;
    stroke: currentColor;
    fill: none;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  body.is-docked #pin-btn {
    display: none;
  }
</style>
</head>
<body>
  <div class="shelf-shell">
    <div class="resize-handle" id="resize-handle" title="Resize shelf"></div>
    <header class="shelf-header">
      <img class="panel-icon" id="panel-icon" alt="" />
      <span class="panel-title" id="panel-title">Shelf</span>
      <div class="header-actions">
        <button class="icon-btn" id="pin-btn" type="button" title="Toggle pin / hover auto-hide" aria-label="Toggle pin">
          <svg viewBox="0 0 16 16">
            <path d="M9.5 2.5L13.5 6.5L12 8L10.5 7.5L7.5 10.5L8 12.5L6.5 14L4.5 11.5L2 14M4.5 11.5L2 9L3.5 7.5L5.5 8L8.5 5L8 3.5L9.5 2.5Z" />
          </svg>
        </button>
        <button class="icon-btn" id="mode-btn" type="button" title="Toggle docked / floating" aria-label="Toggle docked or floating">
          <svg viewBox="0 0 16 16">
            <rect x="2" y="2.5" width="12" height="11" rx="2" />
            <line x1="10" y1="2.5" x2="10" y2="13.5" />
          </svg>
        </button>
        <button class="icon-btn" id="close-btn" type="button" title="Close shelf" aria-label="Close shelf">
          <svg viewBox="0 0 16 16">
            <line x1="4" y1="4" x2="12" y2="12" />
            <line x1="12" y1="4" x2="4" y2="12" />
          </svg>
        </button>
      </div>
    </header>
  </div>
  <script>
    (function () {
      const api = window.shelf;
      if (!api) return;
      const titleEl = document.getElementById("panel-title");
      const iconEl = document.getElementById("panel-icon");
      const pinBtn = document.getElementById("pin-btn");
      const modeBtn = document.getElementById("mode-btn");
      const closeBtn = document.getElementById("close-btn");
      const resizeHandle = document.getElementById("resize-handle");

      function render(state) {
        if (!state) return;
        document.body.classList.toggle("is-dark", Boolean(state.dark));
        document.body.classList.toggle("is-floating", state.mode === "floating");
        document.body.classList.toggle("is-docked", state.mode === "docked");
        titleEl.textContent = (state.panel && state.panel.title) || "Shelf";
        if (state.panel && state.panel.iconUrl) {
          iconEl.src = state.panel.iconUrl;
          iconEl.classList.add("is-visible");
        } else {
          iconEl.removeAttribute("src");
          iconEl.classList.remove("is-visible");
        }
        pinBtn.classList.toggle("is-active", Boolean(state.pinned));
        pinBtn.title = state.pinned
          ? "Pinned open (click for hover auto-hide)"
          : "Hover auto-hide (click to pin open)";
        modeBtn.classList.toggle("is-active", state.mode === "docked");
        modeBtn.title = state.mode === "docked"
          ? "Docked beside page (click to float)"
          : "Floating over page (click to dock)";
      }

      api.onState(render);
      pinBtn.addEventListener("click", () => api.togglePinned());
      modeBtn.addEventListener("click", () => api.toggleMode());
      closeBtn.addEventListener("click", () => api.close());

      document.documentElement.addEventListener("mouseenter", () => api.pointerEnter());
      document.documentElement.addEventListener("mouseleave", () => api.pointerLeave());

      let dragging = false;
      resizeHandle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        dragging = true;
        resizeHandle.classList.add("is-dragging");
        resizeHandle.setPointerCapture(e.pointerId);
        api.resizeStart(e.screenX);
      });
      resizeHandle.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        api.resizeMove(e.screenX);
      });
      const finishResize = () => {
        if (!dragging) return;
        dragging = false;
        resizeHandle.classList.remove("is-dragging");
        api.resizeEnd();
      };
      resizeHandle.addEventListener("pointerup", finishResize);
      resizeHandle.addEventListener("pointercancel", finishResize);
    })();
  </script>
</body>
</html>`;
}
