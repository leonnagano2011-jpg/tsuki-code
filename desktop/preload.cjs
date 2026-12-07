// Gives Forge's pages a tiny bridge to the desktop app — nothing else.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("forgeDesktop", {
  openFolder: () => ipcRenderer.invoke("open-folder"),
  openRecent: (folder) => ipcRenderer.invoke("open-recent", String(folder)),
  recent: () => ipcRenderer.invoke("recent"),
  openInBrowser: () => ipcRenderer.invoke("open-in-browser"),
  copyLink: () => ipcRenderer.invoke("copy-link"),
  platform: process.platform,
});
