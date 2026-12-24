# Container

A button above the message box puts a chat in a container of its own, for trying things without a mess. The container goes when you delete the chat.

- **On the new-chat screen**, "New chat in a container" makes a chat that starts in one.
- **In a chat**, press the cube at the end of the row above the message box. The agent, Files and new terminals work in the container from then on, in `/work`. Files stay where they were. Press again to go back to the folder from before: the container is kept until you delete the chat.

The container starts empty, without your sign-ins. **What you don't push is gone once the chat is deleted.**

It is **not a security boundary**: it uses the machine's network and has no limits. A server you start in it is reachable on the machine's `localhost`, and two containers can't use the same port. To open such a server from elsewhere, forward its port on This device: a container forwards none itself, so that needs access to This device. If the machine has an NVIDIA graphics card set up for Podman (CDI), the container has it too.

## Needs

Linux with rootless Podman, and Pi Roam 1.11.

`Containerfile` says what is in the image: Debian with git, curl, build tools, Python, Node, ripgrep and Neovim. The first container builds it, which takes a few minutes. After a change to the file, the next container builds it again.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.container`. Bring chats that work in a container back to their folder first. A container left over is one `pi-…` in `podman ps --all`.
