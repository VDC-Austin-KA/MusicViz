# Ackerworks Viz — home hub

This turns an always-on computer at home into a Spotify Connect speaker called **Ackerworks Viz**.
Instead of playing through a sound card, it streams the decoded audio privately to
**https://viz.ackerworks.com**. Your phone (or any browser, anywhere) plays that stream, for example
out to your car stereo over Bluetooth or CarPlay, and the visualizer reacts to that exact signal.

```
Spotify ──► home computer (Docker: go-librespot + hub) ──► Cloudflare Tunnel (private, Access-protected)
                                                         ──► viz.ackerworks.com on your phone ──► car / stereo
```

## What you need
- Spotify **Premium** (required for Spotify Connect speakers).
- A computer that stays on: Windows 10/11, macOS, or Linux (a Raspberry Pi 4/5 works too).
- **Docker Desktop** (Windows/macOS) or Docker Engine with the compose plugin (Linux).
- Admin access to the ackerworks.com Cloudflare account (for the one-time tunnel login).

## Set up (about 10 minutes, once)
1. Put the three files of this folder (`docker-compose.yml`, `setup.sh`, `setup.ps1`) in a folder on that computer.
2. Run the setup:
   - Windows: right-click the folder → *Open in Terminal*, then `powershell -ExecutionPolicy Bypass -File .\setup.ps1`
   - macOS / Linux: `./setup.sh`
3. When it prints a **Cloudflare link**, open it, pick **ackerworks.com**, press **Authorize**.
4. When it prints a **Spotify link**, open it (any device), and approve *Ackerworks Viz*.
5. On your phone open **https://viz.ackerworks.com**, sign in with your email code, tap **Play on hub**.

The hub restarts automatically with Docker. To update later, replace `docker-compose.yml` and run
the setup again.

## Using it
- Pick music from the site (your playlists, search, saved links) or from the Spotify app:
  choose the device **Ackerworks Viz**.
- The site plays the stream. Phone → car over Bluetooth/CarPlay works like any other audio.
- Bluetooth adds delay; the site compensates automatically, and *Library → Sync* lets you fine-tune.

## Notes
- go-librespot is an unofficial Spotify client. Spotify's terms don't allow unofficial clients;
  a private stream to yourself is low-profile, but a small risk of Spotify flagging the account remains.
- Linux only: to also play on that computer's speakers, set `HUB_LOCAL_OUTPUT` and the `devices`
  lines in `docker-compose.yml` (see comments there).
- Logs: `docker compose logs -f hub`. Stop: `docker compose down`.

## If Spotify refuses the hub ("failed retrieving aes key with code 1")
Since late 2026 Spotify refuses audio to unofficial speakers (go-librespot) for many accounts.
On Windows, use the official Spotify app instead:
1. Install the Spotify desktop app on the hub computer and sign in.
2. Put `HUB_PCM_TCP=7777` in a `.env` file next to `docker-compose.yml`, then `docker compose up -d`.
3. Build and run the capture helper (needs the .NET 10 SDK):
   `dotnet publish hub/capture -c Release -o <folder>` then run `<folder>\HubCapture.exe`
   (add it to *Startup* so it runs at sign-in). It records only the Spotify app's own output
   (Windows process loopback; no microphone) and pushes it to the hub.
4. In Spotify on your phone, pick this computer as the playback device; the site plays the stream.
