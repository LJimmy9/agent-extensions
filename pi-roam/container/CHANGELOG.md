## [Unreleased]

### Changed

- The cube above the message box is grey like the Share button beside it while the agent works outside the container.

### Security

- A container no longer forwards ports. Its forwards were This device's, and access to the container was enough to list, open and close them. Forward the port on This device instead, which asks for access to This device.

## [0.1.0]

### Added

- A button above the message box puts a chat in a Podman container of its own, deleted with the chat.
