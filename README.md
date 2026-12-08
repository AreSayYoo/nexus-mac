# NEXUS

A Mac Mini companion panel you can use directly from an iPad over your home Wi-Fi, or on a Sidecar display. Launch Mac apps and workspaces, control Apple Music, see system statistics, and keep local notes and snippets.

**The Mac hosts NEXUS. The iPad is the controller.** Buttons on the iPad execute predefined commands on the Mac. The Mac must stay awake, logged in, and running NEXUS. No cloud hosting, npm dependencies, or Sidecar connection is needed for home Wi-Fi mode.

Requires macOS and Node.js 18 or newer. Use a currently supported Node.js LTS release. The Shortcuts launcher requires macOS Monterey or newer and the built-in Shortcuts app.

## Mac Shortcuts

Create your routines in Apple’s Shortcuts app on the Mac. In NEXUS, select **Manage Shortcuts**, choose a routine from the Mac’s list, and select **Add button**. Add as many different routines as you need (up to 100), or remove buttons without deleting the original shortcuts. The picker reads names and identifiers only. Buttons are saved privately as `shortcuts.json` in the active settings folder and are shared by your paired devices. Use **Reload Shortcuts list** after adding or editing routines on the Mac.

Tap a saved button to run it **on the Mac**. NEXUS shows running/completed/failed feedback and permits one shortcut run at a time across paired devices. Other NEXUS controls remain available during a run. Commands use the shortcut’s unique identifier, so renaming a routine does not accidentally run another routine with its old name. Removing a routine in Apple Shortcuts makes its NEXUS button stop working until you remove or replace that button.

Run each routine in Shortcuts on the Mac once to answer any permission prompts. Routines that need a menu choice, dialog, login, or another interactive step may still require attention on the Mac. Only add routines you want your paired devices to be able to run. NEXUS does not collect shortcut outputs, does not run a shortcut automatically on reconnect, and stops waiting after 30 minutes. If a run’s status is unknown, check the Mac before starting it again. Run monitoring is held in memory and resets if NEXUS restarts.

For a first routine, create **NEXUS Test** in Shortcuts with a **Show Notification** action containing “NEXUS is connected.” Run it once on the Mac, then add its button in NEXUS. You can build a focus timer or another routine after that. Apple documents the command-line runner used by this integration in its [Shortcuts guide](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac).

## Clipboard bridge

- **This device → Mac:** Paste or type into **Text to transfer**, then tap **Send to Mac**. The text replaces the Mac’s clipboard; paste it in any Mac app.
- **Mac → this device:** Copy plain text on the Mac, tap **Get text from Mac**, then tap **Copy on this device**. You can also select and copy the received text manually.
- **Clear text** clears only the panel. It leaves the Mac clipboard unchanged.

Transfers are manual and support up to 64 KB of UTF-8 plain text, including line breaks and Unicode. Images, files, and rich formatting are not transferred. The panel never reads either clipboard in the background. Text is not written to NEXUS settings, browser storage, logs, or GitHub; reloading the page or forgetting the pairing clears the panel. The operating system and any clipboard-history software may retain their own copies.

On home-network HTTP, use the iPad’s normal **Paste** menu to put text into the box. Modern browsers restrict programmatic clipboard access to secure contexts, so NEXUS provides an explicit Copy button and manual selection fallback rather than automatic clipboard syncing. See [MDN’s clipboard requirements](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API). Clipboard transfers use your existing paired home-Wi-Fi connection; use them for non-sensitive text on that trusted network.

## Connection status

The header checks your Mac every three seconds while NEXUS is visible. **Mac connected** means the server responded and this browser is paired. If a check fails or takes longer than four seconds, it shows **Reconnecting…**; after three failed checks it shows **Mac unavailable**. The last-response time stays visible during an outage. NEXUS cannot distinguish a sleeping Mac from a stopped server or a Wi-Fi problem.

Mac launchers and settings controls are disabled while disconnected, and stale system statistics are cleared. Your scratchpad and snippets remain available. Checks continue automatically; **Retry now** starts the next check immediately. A recovered connection restores the controls without reloading, preserving any open editor and unsaved changes. Commands are never queued or replayed after reconnection. If a command lost its response, check the Mac before tapping it again.

Checks pause while the page is in the background and resume immediately when you return to it. An offline browser gets a Wi-Fi reminder. If the server no longer recognizes the saved pairing key, NEXUS asks you to pair again. After installing this update with `npm run background:install`, reload the page on your iPad once to load the new indicator.

## Start automatically at Mac login

From the Desktop project folder, run this once:

```sh
npm run background:install
```

Or double-click **Enable NEXUS at Login.command** inside the project folder. The installer copies the app into your user Library, registers a macOS login service, and starts NEXUS in home Wi-Fi mode. No administrator password is required. It can replace a manually started server only after verifying that the process is Node running from this same project folder; it refuses to stop unrelated apps on port 3000.

After setup, close Terminal if you like. NEXUS starts whenever you log into the Mac and restarts if the background process exits. The page displays **Starts automatically at Mac login** when served by that background process. The Mac still needs to remain awake and logged in; automatic startup does not wake it or provide access before login.

| Action | Command | Finder alternative |
| --- | --- | --- |
| Enable startup / update the installed code | `npm run background:install` | Enable NEXUS at Login.command |
| Check whether it is running | `npm run background:status` | NEXUS Status.command |
| Start it now | `npm run background:start` | Start NEXUS.command |
| Stop it for this login | `npm run background:stop` | Stop NEXUS.command |
| Restart it | `npm run background:restart` | Stop, then Start |
| Turn off automatic startup | `npm run background:disable` | Disable NEXUS at Login.command |
| Read recent diagnostic logs | `npm run background:logs` | — |

Stopping it leaves the login service enabled for your next login. Disabling automatic startup stops it and removes its login registration, while preserving all saved settings and pairing keys. To run manually for development, stop the background service first; both modes use port 3000.

### Settings and source updates

The Desktop folder remains your source checkout. The running background app is a separate installed copy, so after changing source files or pulling from GitHub, run **`npm run background:install` again** (or double-click its Finder alternative) to update and restart it. A plain restart uses the already installed code.

The installed app is in `~/Library/Application Support/NEXUS/app`. During the first installation, existing pairing keys, websites, app shortcuts, and workspace settings are copied privately from the project's `.nexus` folder to `~/Library/Application Support/NEXUS/data`. Existing shared settings are not overwritten. After migration, both manual and background launches use this shared data folder, so an iPad should keep its existing pairing. The original project data is retained as a backup. Browser notes/snippets stay in their original browser storage.

The generated login registration is `~/Library/LaunchAgents/com.nexus.mac.plist`; diagnostic logs are in `~/Library/Logs/NEXUS`. These user-specific files and settings are outside the GitHub source checkout. If you manage Node with a version-specific installation and later remove that Node version, reinstall the background service using your current Node.

If automatic startup is blocked, check **System Settings → General → Login Items & Extensions** for Node/NEXUS. If app or tab controls need permission after the first background start, check **Privacy & Security → Automation** for the background Node process. Keep the system firewall enabled; use its normal incoming-connection permission for Node if prompted. Inspect `background:logs` for startup errors.

## Connect an iPad over home Wi-Fi

1. Connect the Mac and iPad to the same trusted home network. Ethernet on the Mac works too, provided it is on the same network.
2. If an older NEXUS server is running, stop it with **Ctrl+C** in its Terminal tab.
3. In Terminal, enter the project folder and start home Wi-Fi mode:

   ```sh
   cd ~/Desktop/nexus
   npm run start:lan
   ```

4. On the **Mac**, open NEXUS in Dia:

   ```sh
   open -a "Dia" "http://localhost:3000"
   ```

5. Expand **Connect your iPad**. Copy a pairing link and transfer it privately to your own iPad. Open that link in your iPad browser. It pairs automatically and removes the key from the address bar. Alternatively, enter one of the displayed network addresses on the iPad, then paste the pairing key from the Mac.
6. Try the **Dia** launcher. Dia should open or come to the front **on the Mac**. Then try a workspace and the media controls.
7. Optional: add the page to the iPad Home Screen. In Safari, use **Share → Add to Home Screen** (you may need **More/View More** first). Enable **Open as Web App** if offered. You can keep using Dia on your Mac. An added Home Screen app may have separate storage, so paste the pairing key there if prompted. [Apple's instructions](https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados).

In manual mode, the terminal prints possible iPad addresses, such as `http://192.168.1.20:3000`. Use the address actually shown on your Mac; this example is not your address. **Do not use `localhost` on the iPad**: that refers to the iPad itself. A `.local` hostname is also shown when available; try the numeric address if name resolution fails.

The iPad remembers its pairing key in that browser. Keep using the same address and browser. If the Mac's IP address changes, restart NEXUS and use the updated link, or reserve its IP address in your router. The `.local` hostname can avoid IP changes on networks that support local name discovery.

### Pairing and privacy

- A device must have the pairing key before it can read Mac statistics or execute commands.
- Pairing details and **Disconnect all paired devices** are available only through `http://localhost:3000` on the Mac. Resetting the key immediately invalidates every old pairing link and saved key.
- The private key is stored in the active data folder (`.nexus/pairing-key` before background installation, or the shared user-Library data folder afterward), with restricted file permissions. The entire `.nexus/` folder is excluded from Git. Never upload it or share pairing links publicly.
- Home Wi-Fi mode uses **HTTP, without transport encryption**. Only use it on a trusted home network. Anyone able to inspect that traffic could obtain the key. Do not forward router port 3000 or place this service behind a public tunnel. This version does not provide remote-away access.
- Network mode accepts private IPv4 source addresses and known Mac hostnames/addresses. It is not a substitute for router/firewall protection. Router proxies and NAT can hide a connection's original source address.
- Failed pairing attempts are throttled. App commands are predefined; this app does not offer a general shell or remote desktop.
- Notes and snippets remain on each device in that browser's unencrypted localStorage. They do not sync across devices and are not backed up to GitHub. Avoid storing credentials or customer data.

### If the iPad cannot connect

- For manual mode, keep Terminal running; closing it stops NEXUS. An installed background service runs independently of Terminal. Wake the Mac and sign in; this version does not wake a sleeping Mac or run before login.
- Confirm you used `npm run start:lan`, rather than `npm start`. Default mode accepts only local connections.
- If macOS Firewall asks, allow incoming connections for Node. Check **System Settings → Network → Firewall → Options** if it was blocked. Do not disable the firewall.
- Avoid guest Wi-Fi or networks with client/device isolation. Both devices must be able to reach each other. A VPN can also block access to local devices.
- Try a numeric address printed in Terminal, including `http://` and `:3000`. If you changed networks after starting NEXUS, stop and restart it.
- After restarting from v1.0, reload the Mac page to load the new interface.
- If the interface loads but pairing fails, copy the current key from the Mac. After too many wrong attempts, wait 15 minutes or reset pairing from localhost on the Mac.
- If buttons connect but app launches fail, verify the apps are installed on the Mac. Apple Music may need macOS Automation permission. Its controls affect Apple Music on the Mac, not audio playing on the iPad.

## Use only on the Mac / Sidecar

```sh
npm start
open -a "Dia" "http://localhost:3000"
```

Run the second command in another Terminal tab. Default mode listens only on `127.0.0.1`, needs no pairing, and retains the existing Sidecar workflow. Move the Mac's Dia window onto the extended iPad display. Ctrl+C stops either server mode. Run only one mode at a time; both use port 3000.

## Launchers and workspaces

The launcher starts with Jump Desktop, Dia, Terminal, Finder, VS Code, GitKraken, Music, ChatGPT, and Grok Bot. You can change its buttons with **Manage apps**.

| Workspace | Apps opened, in order |
| --- | --- |
| Work workspace | Jump Desktop, Dia |
| Developer workspace | Terminal, Visual Studio Code, GitKraken, Dia |

Workspaces launch apps; they do not arrange windows or open a particular repository. A workspace stops at the first failed launch; earlier apps may already have opened. The app catalog and default profiles are configured in `server.js`. Workspace selections can also be changed in the interface.

### Edit a workspace

1. Open **Edit workspaces** below the workspace launch buttons on your Mac or a paired iPad.
2. Choose **Work workspace** or **Developer workspace**.
3. Select at least one app. Newly selected apps are added to the end of the launch order.
4. Use the up/down arrows to change the order, then select **Save workspace**.
5. Launch the workspace using its regular button. Launches always use the last saved choices.

Settings are saved on the Mac in the active data folder’s `workspaces.json` and survive a NEXUS restart. Both server modes use the same settings. This local file is excluded from GitHub alongside the pairing key; copy it privately if you want to back up your personal selections. Other paired devices use the saved choices when they launch a workspace. Use **Reload saved choices** to refresh an open editor.

If another device saved changes while your editor was open, NEXUS asks you to reload instead of overwriting them. NEXUS asks before discarding unsaved choices when changing profiles or closing the editor. Your browser may also warn before leaving the page when supported. Empty selections, duplicate apps, unknown apps, and new workspace names are rejected by the server. This version edits the two existing profiles.

If the settings file is corrupt, NEXUS stops at startup with an explanation. With NEXUS stopped, restore a valid copy or move `.nexus/workspaces.json` aside to return to the defaults. Your pairing key is separate and does not need to change.

| Button | macOS app name / bundle |
| --- | --- |
| Dia | `Dia` / `Dia.app` |
| GitKraken | `GitKraken` / `GitKraken.app` |
| VS Code | `Visual Studio Code` / `Visual Studio Code.app` |
| Jump Desktop | `Jump Desktop` / `Jump Desktop.app` |
| Terminal | `Terminal` / `Terminal.app` |
| Finder | `Finder` / `Finder.app` |
| Music | `Music` / `Music.app` |
| ChatGPT | `/Applications/ChatGPT.app` |
| Grok Bot | `/Applications/Grok Bot.app` |

If macOS cannot find an app, check its name in Applications and move it there from its installer disk image. The browser is [Dia by The Browser Company](https://www.diabrowser.com/).

## Manage application shortcuts

**ChatGPT** and **Grok Bot** are included with the existing launch buttons. Their buttons target the installed `/Applications/ChatGPT.app` and `/Applications/Grok Bot.app` bundles. If you want ChatGPT Classic instead, choose **ChatGPT (Classic)** in the installed-app list and add it as a separate shortcut.

Select **Manage apps** below the application launcher to add more installed Mac apps, or remove a shortcut. The picker reads apps from Applications, your user Applications folder, and the standard system-app folders. It runs when you open or reload the app editor. Changes are available to your paired iPad and survive a restart.

Removing a shortcut does not uninstall the app. Existing workspace references keep working; an app can be hidden from the launcher while still being used in a saved workspace. To restore a shortcut, select that installed app again and add it. App configuration is saved privately as `apps.json` in the active data folder and is not published to GitHub.

## Website shortcuts in Dia

Website buttons are modular. NEXUS starts with **Slack, Confluence, Gmail, Jira, Zoho Desk, GoTo, and Calendar**; you can add, rename, edit, and remove shortcuts in the interface without changing code. The starting entries need your real URLs or selected pins before they can launch. NEXUS does not guess your company's Jira/Confluence/Zoho addresses, Google account, or which GoTo/Calendar product you use.

### Set up one of your pins

1. Open Dia on your Mac, with the relevant profile available.
2. In NEXUS, tap a website marked **Set up**, or select **Edit websites**.
3. Select **Choose from Dia pins**. If macOS asks, allow the Terminal/Node process running NEXUS to control Dia.
4. Choose the correct pinned tab. NEXUS fills its URL, Dia profile, and tab reference.
5. Select **Save website**, then tap the website button.

The pin picker reads pinned-tab titles, URLs, and profile names across Dia's available profiles; it does not read page contents. It runs only when you ask to load pins. A paired iPad can use the same picker.

When you tap a configured shortcut with a saved pin, NEXUS uses a direct native AppleScript lookup of that tab's ID in the saved profile, avoiding a full scan of every tab's properties. It switches profiles only when necessary and confirms that the requested tab is selected in Dia's front window before reporting success. Its tab reference lets NEXUS focus the same pin even if you have navigated away from its original URL. If that pin is unavailable, NEXUS looks for an exact matching URL in that profile, preferring a pin over an ordinary tab. YouTube’s `youtube.com` and `www.youtube.com` addresses are treated as equivalent, including the redirect from HTTP to HTTPS; video paths, query strings, and account selectors remain distinct. It does not reload, close, repin, or overwrite an existing tab. If nothing matches, it opens a new ordinary tab at the saved URL.

A missing explicitly named profile produces an explanation rather than opening in another account. With no profile specified, NEXUS uses the active Dia profile when available. If Dia is closed and no profile was specified, the URL is opened in Dia using its normal external-link behavior. If you saved an explicit profile, open Dia first so NEXUS can find it. Private/incognito windows are not an intended target.

### Add more sites

Select **+ Add website**, give the button a unique name, then choose a Dia pin or enter an `https://` or `http://` URL. The optional profile field accepts an exact Dia profile name. Save, and the new button appears immediately. You can keep up to 50 shortcuts. Changing a URL or profile clears the old pin reference so the button cannot accidentally jump to the previous pin.

**Remove website** removes only the NEXUS shortcut; it leaves the Dia pin/tab unchanged. You can remove the starter entries too. Clearing a URL keeps the button as an unconfigured entry.

All shortcut settings are stored on your Mac in the active data folder’s `sites.json`, survive a restart, and are available to paired devices. This file is ignored by Git, so private work URLs, profile names, and pin identities stay out of the public repository. To back up your personal shortcuts, copy this file privately. GitHub stores the feature's source code, not your configured links. A settings conflict asks you to reload saved links before saving. If this settings file becomes corrupt, restore a valid copy or move it aside with NEXUS stopped; this resets website shortcuts to the initial entries without changing workspace settings or pairing keys.

The native integration uses Dia's installed scripting dictionary via macOS JavaScript for Automation. If it cannot control Dia, check **System Settings → Privacy & Security → Automation** for the process running NEXUS. New tabs, existing-tab focus, and pin discovery depend on that permission. If switching feels slow, reload NEXUS and check for macOS permission prompts. A browser page may still take time to render after its tab has been selected. [Dia's AppleScript support](https://www.diabrowser.com/changelog/mac/1-7-0).

## Install GitKraken Desktop

If Homebrew is installed:

```sh
brew install --cask gitkraken
open -a "GitKraken"
```

Alternatively, [download GitKraken Desktop](https://www.gitkraken.com/download), choose the Mac installer matching your processor (Apple Silicon for an M-series Mac Mini, Intel for an Intel Mac), open the DMG, and drag GitKraken into Applications. Complete sign-in when it opens. See the [official installation guide](https://help.gitkraken.com/gitkraken-desktop/how-to-install/) for current macOS requirements.

## Get a copy from GitHub

```sh
git clone https://github.com/AreSayYoo/nexus-mac.git nexus
cd nexus
npm run start:lan
```

After editing your local copy, review and commit changes with GitKraken, then push them to GitHub. Local edits are backed up online only after they are committed and pushed. The repository contains source code, not your private pairing key or browser data.

## Development and checks

```sh
npm test
```

Tests exercise anonymous access restrictions, pairing and key reset, key persistence, host/origin validation, request limits, throttling, both modes, predefined launcher/workspace/media commands, workspace validation, saving and launch order, persistence across restart, conflicting edits, failed writes, modular website CRUD, URL validation, pin selection, and simulated Dia tab/profile routing. Test commands simulate macOS actions so no apps open during the suite. An actual iPad-to-Mac connection and macOS Automation prompts require checking on your devices.
