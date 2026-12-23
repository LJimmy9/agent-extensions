## [0.1.0]

### Added

- A camera button above every message box: a tap puts a picture of the page as it looks into the message being written, as an attached file. Draft, focus and keyboard stay as they are.
- What goes wrong is said over the camera, with Try again.
- A message sent before its picture is ready waits for it and goes with it. Send without it is there for who won't wait.

### Changed

- The picture goes straight into the message. It is no longer copied to the clipboard, and the notice with Attach to message is gone.
- The picture is there sooner: the page's stylesheets and fonts are read ahead.
- A failed upload is told once, by Pi's own notice.

### Fixed

- A message sent from another plugin's card while its picture is made goes with the quote and its words, not without them.
- A picture that takes longer than 10 seconds is stopped and says so, instead of staying at work until a reload.
- On a narrow phone the camera no longer pushes the row above the message box onto a second line.
- After a tap on a touch screen the camera no longer stays darker.
- Pictures no longer stay in the page's memory until the session is left.
- A send that waits for its picture outlives a visit to another session and another plugin's reload, instead of going without it.
- `/clear` in any capitals clears at once while a picture is made, instead of being sent as a message.
- The buttons in the camera's box are tall enough for a finger.
