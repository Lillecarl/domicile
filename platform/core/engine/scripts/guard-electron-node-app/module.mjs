// What guard-electron-node.sh's preload imports: import() from Node's code,
// and import.meta in a module of Node's, are Node's to answer, not the page's.
// `electron` is the preload's, by name.
import { contextBridge, ipcRenderer } from "electron";

export const here = import.meta.url;
export const names = `${typeof contextBridge} ${typeof ipcRenderer}`;
