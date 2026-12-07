# NEXUS

A Mac Mini companion panel you can use directly from an iPad over your home Wi-Fi, or on a Sidecar display. Launch Mac apps and workspaces, control Apple Music, see system statistics, and keep local notes and snippets.

**The Mac hosts NEXUS. The iPad is the controller.** Buttons on the iPad execute predefined commands on the Mac. The Mac must stay awake, logged in, and running NEXUS. No cloud hosting, npm dependencies, or Sidecar connection is needed for home Wi-Fi mode.

Requires macOS and Node.js 18 or newer. Use a currently supported Node.js LTS release.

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

The terminal prints possible iPad addresses, such as `http://192.168.1.20:3000`. Use the address actually shown on your Mac; this example is not your address. **Do not use `localhost` on the iPad**: that refers to the iPad itself. A `.local` hostname is also shown when available; try the numeric address if name resolution fails.

The iPad remembers its pairing key in that browser. Keep using the same address and browser. If the Mac's IP address changes, restart NEXUS and use the updated link, or reserve its IP address in your router. The `.local` hostname can avoid IP changes on networks that support local name discovery.

### Pairing and privacy

- A device must have the pairing key before it can read Mac statistics or execute commands.
- Pairing details and **Disconnect all paired devices** are available only through `http://localhost:3000` on the Mac. Resetting the key immediately invalidates every old pairing link and saved key.
- The private key is stored locally in `.nexus/pairing-key`, with restricted file permissions. The entire `.nexus/` folder is excluded from Git. Never upload it or share pairing links publicly.
- Home Wi-Fi mode uses **HTTP, without transport encryption**. Only use it on a trusted home network. Anyone able to inspect that traffic could obtain the key. Do not forward router port 3000 or place this service behind a public tunnel. This version does not provide remote-away access.
- Network mode accepts private IPv4 source addresses and known Mac hostnames/addresses. It is not a substitute for router/firewall protection. Router proxies and NAT can hide a connection's original source address.
- Failed pairing attempts are throttled. App commands are predefined; this app does not offer a general shell or remote desktop.
- Notes and snippets remain on each device in that browser's unencrypted localStorage. They do not sync across devices and are not backed up to GitHub. Avoid storing credentials or customer data.

### If the iPad cannot connect

- Keep Terminal running. Closing it stops NEXUS. Wake the Mac and sign in; this version does not wake a sleeping Mac or run before login.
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

The launcher includes Jump Desktop, Dia, Terminal, Finder, VS Code, GitKraken, and Music.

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

Settings are saved on the Mac in `.nexus/workspaces.json` and survive a NEXUS restart. Both server modes use the same settings. This local file is excluded from GitHub alongside the pairing key; copy it privately if you want to back up your personal selections. Other paired devices use the saved choices when they launch a workspace. Use **Reload saved choices** to refresh an open editor.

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

If macOS cannot find an app, check its name in Applications and move it there from its installer disk image. The browser is [Dia by The Browser Company](https://www.diabrowser.com/).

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

Tests exercise anonymous access restrictions, pairing and key reset, key persistence, host/origin validation, request limits, throttling, both modes, predefined launcher/workspace/media commands, workspace validation, saving and launch order, persistence across restart, conflicting edits, and failed writes. Test commands simulate macOS actions so no apps open during the suite. An actual iPad-to-Mac connection and macOS Automation prompts require checking on your devices.
