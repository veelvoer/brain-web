# Brain web

A small website for reading and editing an Obsidian-style folder of markdown notes (a "vault") on your phone and your computer. Zero dependencies, only Node 20 or newer.

- Home screen with areas, recent notes and a search box; folder pages and breadcrumbs
- Markdown with wikilinks, callouts, tables, tasks, backlinks and a table of contents
- Photo albums with captions and a lightbox; mp4 and webm video with seeking
- 2D and 3D graph of all notes with fixed colors per top-level folder, a lot of zoom, touch and keyboard controls
- Editor, new notes and folders, rename, delete with undo
- Works on phones: bottom navigation, safe areas, no sideways scrolling; dark and light theme
- Optional: AI apps can connect over MCP (OAuth, approval inbox)

## Install

```sh
git clone https://github.com/veelvoer/brain-web.git ~/brain-web
cd ~/brain-web
node server.js hash 'your password'          # prints the password hash
mkdir -p ~/.config && cp deploy/brain-web.env.example ~/.config/brain-web.env
$EDITOR ~/.config/brain-web.env              # VAULT, hash, session secret, PUBLIC_URL
```

Run it by hand to try it: `set -a; . ~/.config/brain-web.env; set +a; COOKIE_SECURE=0 node server.js` and open http://127.0.0.1:3510.

As a service: copy `deploy/brain-web.service.example` to `/etc/systemd/system/brain-web.service`, replace `YOUR_USER`, then `sudo systemctl enable --now brain-web`. Put it behind HTTPS (Caddy or nginx) before using it over the internet. The server refuses to start without a password hash and a session secret.

## Update

```sh
cd ~/brain-web && ./update.sh
```

It pulls the newest version, checks the files, and restarts the service. If you changed files yourself, it stops and tells you. Reload the site once in your browser afterwards.

## Notes on the vault

- Top-level folders get a fixed color (00 grey, 01 blue, 02 purple, 03 yellow, 04 green, 05 orange, 06 pink).
- Photo albums: one folder per memory with a note and its photos, named `<Place> 01 - <description>.jpg`.
- Notes are plain markdown files; nothing is stored in a database.

## Phone as webcam (robot page)
Only when the optional robot page is set up (`ROBOT_SOCKET`). The phone sends its camera picture (no sound) straight to the PC over the local network with WebRTC; face following keeps running. The switch "Webcam naar pc" is off by default; once on, it resumes every time the page runs, and a red label shows while it is on.

- **Paired PC (no window, no OBS):** a daemon on the PC (not in this repo) fetches connection data with its own token (`POST /api/jef/cam`), receives the picture and writes it to a v4l2loopback camera. Offer and answer, including the encryption fingerprints, are signed with a key from the pairing code. Once a PC is paired, the phone answers only that PC.
- **Not paired:** `https://<your-site>/robot/webcam.html` shows the picture, for example as an OBS browser source (1280x720; `?vul` fills the window). Sign in there with your brain password.

The server only passes on the connection data; the video never goes through it. There is no STUN or TURN server, so phone and PC must be on the same network (guest Wi-Fi often blocks this).

## Agents page (optional)
Set `AGENTS_HOME` to your Hermes folder (for example `/home/you/.hermes`) to get a page with all your AI agents: status, duration, steps, recent activity, chats and scheduled jobs. It is read-only and needs the normal login. Raw transcripts never leave the server: only goals, tool names and short masked summaries do (`agents.js`, tests: `node --test`).

Steps are estimated from what an agent does, unless it writes a plan in `<AGENTS_HOME>/agent-plans/<delegation id>-<task>.json`: `{"goal": "exact task", "steps": [{"title": "Build", "status": "done"}, {"title": "Test", "status": "active"}]}` (or markdown: `# exact task`, then `- [x]`, `- [~]`, `- [ ]` lines).

## Security

Your password and session secret live only in the environment file, never in this repository. Do not commit `~/.config/brain-web.env`. Use a long password.

## License

MIT

## Face unlock (robot page)
Optional and off by default. The phone recognises your face in the browser ([face-api](https://github.com/vladmandic/face-api) 1.7.15, MIT, self-hosted in `public/robot/gezicht/`, loaded only when used) and answers a one-time challenge from the PC (over the network, see below, or over the lamp). Face samples and the pairing code stay in that browser's localStorage; nothing goes to the server. It needs a PC daemon, which is not in this repo.

## PC lock from the phone (robot page)
Only when the robot page is set up. `pclink.js` relays messages between the signed-in phone (`POST /api/jef`) and a daemon on your PC that calls in with a long poll (`POST /api/jef/pc`), so the PC needs no open port. Tap an NFC card on the phone (Chrome on Android) to unlock or lock the PC.

- Phone and PC share a pairing code that is never sent. Commands are signed (HMAC-SHA256) over a one-time number from the PC that expires after 10 seconds; the PC's answers are signed too. The relay cannot forge an unlock, it can only drop messages.
- The PC signs in with a token derived from the code; the server stores only its hash (`pclink.json` in the state directory).
- Limit: this server also serves the page that holds the code. Whoever controls the server could change that page.
- Card numbers can be copied: treat a card as convenience, not strong security.
- Free commands (off until switched on at the PC): the robot's brain may propose a command as text. The page shows it, needs a spoken yes within 30 seconds and a face check, then signs exactly that text. The PC decides whether that is enough (opening programs, read-only commands) or whether it also wants a click in a dialog on the PC (everything else). Output is encrypted between PC and phone. Nothing runs on this server. The limit above weighs more with this on.
