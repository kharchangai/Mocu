---
id: mocu-bundled-ssh
title: "Mocu extension — SSH"
description: "Use for SSH setup, command inputs and troubleshooting. Provides secure access to remote servers over SSH using configured connection settings."
keywords:
  - "SSH"
  - "ssh"
  - "ssh"
  - "ssh_upload"
  - "ssh_download"
---
# SSH

Provides secure access to remote servers over SSH using configured connection settings.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `ssh`

Install from Extensions in Integrations. Open SSH Workbench from Apps. For chat, select it with /extension or assign it to the saved agent.

Use only a host the user manages and the account they specify. Confirm the remote directory and transfer direction. For a transfer, verify the destination and report the resulting file name. Keep authentication material out of chat.

Permissions declared: `shell`.

## Settings

- `SSH_HOST_ENV` — Name of the environment variable containing the remote server hostname or IP address. Enter the variable name only, not its value.
- `SSH_USERNAME_ENV` — Name of the environment variable containing the SSH username. Enter the variable name only, not its value.
- `SSH_PORT` — SSH service port on the remote server.
- `SSH_PASSWORD_ENV` — Name of the environment variable containing the SSH password. Enter the variable name only, not its value.
- `SSH_PRIVATE_KEY_PATH` — Optional path to the private key file used for authentication. Configure the key on this computer; do not paste private key contents here. If set, it is used instead of the password.
- `SSH_KEY_PASSPHRASE_ENV` — Optional name of the environment variable containing the private key passphrase. Enter the variable name only, not its value.
- `ENV_FILE_PATH` — Path to the .env file containing the SSH environment variables.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `ssh` — Connect to a server over SSH

Connects to a remote server over SSH using the configured settings. Host, username, and password config values are environment-variable names only; never ask for or expose their values. Use this command to carry out tasks the user requests on that server.

### `ssh_upload` — Upload a file to the SSH server

Upload a local file to the configured server over SFTP. Input must include localPath (an absolute path on this computer) and remotePath. Existing destination files are not overwritten unless overwrite is explicitly true.

### `ssh_download` — Download a file from the SSH server

Download a remote file from the configured server over SFTP. Input must include remotePath and localPath (an absolute destination path on this computer). Existing destination files are not overwritten unless overwrite is explicitly true.
