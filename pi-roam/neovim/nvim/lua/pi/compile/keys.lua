-- The keys inside the output of a command: key, action (a function in
-- compile/output.lua), what it does. The global ones are in pi/keys.lua.
return {
    { "<CR>", "jump", "Open the place this line names" },
    { "]]", "next_place", "The next place" },
    { "[[", "previous_place", "The place before" },
    { "r", "again", "Run the command again" },
    { "s", "stop", "Stop the command" },
    { "q", "hide", "Hide the output; the command runs on" },
    { "g?", "help", "These keys" },
}
