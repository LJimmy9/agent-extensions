// The pane's token on the page: another plugin opens the pane with `useSessionSide().open(NeovimPane)`.

import { plugin } from "@earendil-works/pi-roam/v1/web";

export const NeovimPane = plugin("jl.neovim").sidePart<undefined>("pane");
