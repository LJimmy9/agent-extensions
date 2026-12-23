## [Unreleased]

### Changed

- `/clear` alone works in any capitals.
- In the `/` list, clear stands below compact, so Enter after `/` picks what it did before.

### Fixed

- Two clears at the same moment left two "New context" marks.
- A failure in the plugin's part of the message box no longer takes the coding view with it: Pi's own message box shows.
- Another plugin's message box in place of this one made the page work without end.
- An open page kept the old message box after Pi's transcript plugin reloaded.

## [0.1.0]

### Added

- `/clear` in a session's message box, and Clear context in the command menu: from the next message on, the agent sees none of the conversation so far. The messages stay readable above a "New context" mark.
