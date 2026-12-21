# SSH keys

_Sign in to your servers via SSH without a password._

![Stored SSH keys.](../../frontend/public/help/en/dark/classic/settings-ssh.jpg)

<sub>Stored SSH keys.</sub>

1. Create a key on your computer, e.g. with ssh-keygen -t ed25519.
2. Enter a name, e.g. "Laptop".
3. Paste the content of the .pub file into "Public key". The private key stays on your computer.
4. Click "Add key".

- The switch "New servers" places the key on newly created servers automatically.
- The bin removes a key from the portal.
- In the server details under Access you add a key to a server or remove it. With the last key, the SSH endpoint created for it in Public Access goes too.
