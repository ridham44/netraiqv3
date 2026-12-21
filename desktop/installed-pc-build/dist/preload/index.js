"use strict";

// src/preload/index.ts
var import_electron = require("electron");
import_electron.contextBridge.exposeInMainWorld("netraiq", {
  api: (method, url, body) => import_electron.ipcRenderer.invoke("api", method, url, body),
  openLogs: () => import_electron.ipcRenderer.invoke("open-folder", "logs")
});
