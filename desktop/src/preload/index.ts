// The only bridge between the window and the backend (contextIsolation on, no Node in the window).
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("netraiq", {
  api: (method: string, url: string, body?: unknown) => ipcRenderer.invoke("api", method, url, body) as Promise<{ status: number; data: any }>,
  openLogs: () => ipcRenderer.invoke("open-folder", "logs"),
});
