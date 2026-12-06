"use strict";

// Sandboxed preload for the Shelf header/card chrome (main/shelf-page.ts).
// Hosted panel content (e.g. extension side panels) never receives this bridge.
const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("shelf", {
  onState: (callback) => subscribe("shelf:state", callback),
  close: () => ipcRenderer.send("shelf:close"),
  toggleMode: () => ipcRenderer.send("shelf:toggle-mode"),
  togglePinned: () => ipcRenderer.send("shelf:toggle-pinned"),
  resizeStart: (screenX) => ipcRenderer.send("shelf:resize-start", screenX),
  resizeMove: (screenX) => ipcRenderer.send("shelf:resize-move", screenX),
  resizeEnd: () => ipcRenderer.send("shelf:resize-end"),
  pointerEnter: () => ipcRenderer.send("shelf:pointer-enter"),
  pointerLeave: () => ipcRenderer.send("shelf:pointer-leave"),
});
