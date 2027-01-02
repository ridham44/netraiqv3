import { contextBridge, ipcRenderer } from "electron";

const ask = (what: string) => (a?: unknown) => ipcRenderer.invoke("workpass", what, a);
contextBridge.exposeInMainWorld("workpass", { version: process.argv.find((a) => a.startsWith("--workpass="))?.slice(11) ?? "", ...Object.fromEntries(["chooseFolder", "oldData", "importOld", "restore", "autostart", "openFolder"].map((x) => [x, ask(x)])) });
