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

## Security

Your password and session secret live only in the environment file, never in this repository. Do not commit `~/.config/brain-web.env`. Use a long password.

## License

MIT
