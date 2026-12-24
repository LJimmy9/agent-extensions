// The agents' tools of the plugin: one that reads what `:Compile` came to. It only reads: agents neither start nor stop
// a command in Neovim.

import { agentTool, type IdOf } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { neovimPlugin } from "./plugin.ts";

/** The tools' switches, each the last part of its tool's name. */
export const NEOVIM_SWITCHES = ["output"] as const;

/** The agents' tools (`jl.neovim.tools`): a place can switch them off. */
export const NeovimToolsKind = neovimPlugin.thing("tools", toolSwitches(NEOVIM_SWITCHES, "Neovim"));
export type NeovimToolsId = IdOf<typeof NeovimToolsKind>;

/** `jl__neovim__tools__output` */
export const OUTPUT_TOOL = agentTool(NeovimToolsKind.name, "output");
