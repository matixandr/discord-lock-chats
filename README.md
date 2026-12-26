# LockChats

A [Vencord](https://vencord.dev) userplugin that locks individual Discord chats behind a PIN, a password or Windows Hello (face, fingerprint or Windows PIN).

## Features

- Lock any DM, group DM, channel, forum or thread from its right click menu. Threads and forum posts share the lock of their parent channel.
- Unlock with a PIN, a password or Windows Hello. Windows Hello can also be enabled alongside a PIN or password.
- Messages of a locked chat turn into drifting dots, like spoilers on Telegram. Once you unlock the chat, the dots fly together to form the actual messages.
- The dots are not just an overlay: until you unlock the chat, only random letters of a similar length are rendered underneath.
- Locked chats are not marked as read while they are open.
- Text and attachments from locked chats are also hidden in search results, pinned messages and the inbox.
- Desktop notifications from locked chats don't reveal the sender or the message.
- Chats lock again when you switch to another chat, after some time without input and, optionally, when Discord loses focus.
- After 5 wrong attempts in a row, further attempts are blocked for 30 seconds. This doubles with every additional wrong attempt, up to 15 minutes.

## Security

LockChats keeps people who use or look at your unlocked PC out of your chats. **It is not encryption**, and it doesn't protect you from someone who knows what they are doing and has access to your Windows account:

- Disabling the plugin or starting Discord without Vencord gives access to all chats. So does opening Discord on another device.
- Anyone who can open the developer tools can bypass the lock.
- The names of locked chats, who wrote when and roughly how long each message is stay visible.

Your PIN or password is never stored, only a salted PBKDF2-SHA256 hash of it. The hash stays on your device and is not included in Vencord's settings export or cloud sync.

## Installation

Userplugins need a Vencord build from source. If you don't have one yet, follow the [Vencord installation guide](https://docs.vencord.dev/installing/) first. An up to date version of Vencord is required.

1. Clone this repository into the `src/userplugins` folder of your Vencord checkout:

   ```sh
   cd Vencord
   git clone https://github.com/matixandr/discord-lock-chats src/userplugins/lockChats
   ```

2. Build Vencord, and inject it if you haven't already:

   ```sh
   pnpm build
   pnpm inject
   ```

3. Fully restart Discord and enable **LockChats** in the Vencord plugin settings.

To update, run `git pull` inside `src/userplugins/lockChats`, then build and restart again.

## Usage

Right click a chat and select **Lock Chat**. The first time, you are asked to choose how you want to unlock your chats.

To remove a lock, right click the chat again and select **Remove Chat Lock**. The unlock method can be changed in the plugin settings or the Vencord Toolbox.

| Setting | Default |
| --- | --- |
| Lock a chat again as soon as you switch to another one | On |
| Lock all chats again when the Discord window loses focus | Off |
| Lock all chats again after this many minutes without any input | 5 |
| Hide the sender and content in desktop notifications from locked chats | On |

### Windows Hello

Windows Hello requires Windows 10 or later, the Discord desktop app, and a face, fingerprint or PIN set up under **Settings > Accounts > Sign-in options**. PINs and passwords work everywhere Vencord does.

### Forgot your PIN or password?

Run this in the developer tools console and restart Discord. It resets the unlock method and removes all locks:

```js
Vencord.Api.DataStore.del("LockChats_data")
```

## License

[MIT](LICENSE)
