// The only bridge between the sandboxed renderer and Electron. Built as CommonJS (.cjs) because a
// sandboxed preload can't be an ES module.
import { contextBridge } from "electron";

const api = {
	ping: (): string => "pong",
};

export type LokkitApi = typeof api;

contextBridge.exposeInMainWorld("lokkit", api);
