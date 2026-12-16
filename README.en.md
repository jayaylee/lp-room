# LP Room

A web page for listening to YouTube music on an **LP turntable**. Search for an album and LP Room files its real LP in your crate: sides, jacket, label and vinyl color. Put it on the turntable and drop the needle to play the official audio from YouTube. The tonearm creeps inward track by track, and the record flips when a side ends.

![LP Room in use: The Black Skirts' TEAM BABY spinning on the turntable, the NOW PLAYING jacket and crate on the right, and side A's track list below](docs/screenshot.webp)

[한국어 안내 → README.md](README.md)

- All you need is a **browser + Python 3**. Python only runs a tiny local web server.
- The basics (album search, LP info, playing songs you add by link) work **without any account or key**.
- Keys are optional. They let LP Room find audio and LP details for more albums.

---

## Quick start

1. Download this folder and unzip it.
2. Open the launcher for your system:

   | System | Run |
   | --- | --- |
   | macOS | double-click `start.command` |
   | Windows | double-click `start.bat` |
   | Linux / terminal | `./start.sh` |

3. Your browser opens http://localhost:8770. Click a record in the crate.

To stop, press `Ctrl+C` in the launcher window or close it.

---

## Requirements

| What | Notes |
| --- | --- |
| Browser | Recent Chrome, Edge, Safari or Firefox |
| Python 3 | For the local server. Get it at https://www.python.org/downloads/ (on Windows, tick **Add python.exe to PATH**) |
| Internet | To reach YouTube, MusicBrainz and the Cover Art Archive |

> **Why a server?** The YouTube player refuses to play in a page opened straight from disk (`file://`), so LP Room is served from `http://localhost`. The server listens only on your own machine (`127.0.0.1`); other devices can't reach it.

### If it won't start

- **macOS says "unidentified developer":** right-click `start.command` → **Open** → **Open**. Or run `./start.sh` in Terminal.
- **macOS asks to install `python3`:** accept the Command Line Tools install, or install from python.org.
- **The Windows window closes at once:** Python is missing or not on PATH. Reinstall it and tick **Add python.exe to PATH**.
- **`Address already in use`:** it's already running. Close the other launcher window or use another port.
- **Run it by hand:**

  ```bash
  cd web
  python3 -m http.server 8770 --bind 127.0.0.1
  ```

- **Another port:** `PORT=9000 ./start.sh` (Windows: `set PORT=9000`, then `start.bat`). If you restricted your YouTube key to websites, add the new address to the key too.

---

## Share on your network (lab or home)

Your computer can serve LP Room to people on the same Wi-Fi or LAN, who open it in their own browsers. It isn't exposed to the whole internet.

1. Start it
   | OS | How |
   |---|---|
   | macOS | double-click `start-lan.command` (or `./start.sh --lan` in Terminal) |
   | Windows | double-click `start-lan.bat` (or `start.bat lan`) |
   | Linux | `./start.sh --lan` |
2. Share the address the window prints (e.g. `http://10.0.0.12:8770`).
3. It works while that window stays open. Stop it with Ctrl+C or by closing the window.

Good to know:
- **Everyone has their own crate and keys.** They're stored in each person's browser; nothing is saved on your computer.
- **Each address is separate, too.** In the same browser, `localhost:8770` and `http://<your IP>:8770` keep different crates and keys. If you switch addresses, enter your keys and Discogs token in 🔑 again.
- **YouTube key:** each person should add their own. People sharing one key share its daily quota (10,000). If your key is restricted to websites, add `http://<your IP>:8770/*`.
- **Staying awake:** on macOS your computer won't idle-sleep while sharing. Closing a laptop lid can still put it to sleep.
- **The address can change** when you reconnect to the network, so check what the window prints.
- **Can't connect?** Check that you're on the same network and that a firewall isn't blocking Python. Some campus or office Wi-Fi blocks device-to-device connections (then use wired LAN or a private network tool such as Tailscale).
- Only share on networks you trust (on public Wi-Fi, run it without `--lan`).

## First steps

1. The crate starts empty, and the **guide** opens once. Open it again anytime with the **Guide** button at the top right. The page starts in Korean; switch with the `English` button at the top right.
2. Type an **album, artist or song title** in the crate's search box (for example `Random Access Memories`, `Radiohead`, `Get Lucky`).
   - Results show the **most famous LPs first**, by all-time plays on ListenBrainz. For an artist, their studio albums come first.
   - For a song title, you get the records by the song's **original artist** (found through iTunes search rankings).
3. Click a result to file it and put it on the turntable. `+` only files it.
   - `LP` / `2LP` badge: the album really came out on vinyl. `Virtual LP`: no vinyl release was found, so sides are split by length.
4. Use the A/B tabs in the track list to jump to a track. The needle lands in the groove where that track starts.
5. Some albums don't connect to audio right away. Then either:
   - **Paste a YouTube Music album link (no key, recommended).** In YouTube Music or YouTube, open an album playlist → **Share → Copy link**, and paste it into the search box. LP Room finds the album, **adds it to the crate**, and links all its tracks at once. If the album is already in the crate, the link goes to it, and whatever is playing keeps playing. The 🔗 button in the track list header shows the same tip. No search quota is used.
   - **Add a YouTube API key** so each track is found automatically. See [API keys](#api-keys-optional).

---

## Controls

| What | How |
| --- | --- |
| Play / pause | ▶, click the tonearm, the START/STOP button on the plinth, or `Space` |
| Skip 10 s | `←` `→` or the seek bar |
| Next / previous track | `N` / `P` or ⏭ ⏮ |
| Drop the needle anywhere | Click a groove on the spinning record |
| Pick a track | Side tab (A/B/C/D) in the track list → click a track |
| Shuffle LPs, repeat one, volume | Buttons in the control row |
| Vinyl crackle | **Crackle knob** next to volume: drag up/down, scroll, or use the arrow keys, from 0% (off) to 100%. 33% is the default (subtle); double-click to reset. |
| Remove a record | Hover a jacket and click `✕` (or select it and press `Delete`) |
| Add a single YouTube song | Paste a YouTube link into the search box |
| Turn a long medley video into an LP | Paste the video link. Track times from the description or comments (or pasted by you) become the LP's tracks |
| Language | `한국어` / `English` button at the top right. Song, album and artist names show in **English, then the original language** (the Korean view shows **Korean, then English, then the original**), using MusicBrainz's Korean and English releases and aliases. Hover a name to see the original |

What the turntable does:

- **Tonearm:** grooves are spaced by real track lengths, and the needle follows your position across the whole side, moving inward.
- **Side change:** at the end of a side the record spins in the run-out groove, the arm lifts, and the record flips. A 2LP set swaps to the second disc.
- **Label:** the real label photo when there is one; otherwise a printed label designed from the album cover.
- **Crackle:** irregular ticks and pops only while the needle is on the record, with no constant hiss. YouTube audio can't be processed, so the crackle is synthesized in the browser and mixed in.
- **NOW PLAYING:** the current jacket stands large at the top right, and the `Audio · channel ✓` link shows exactly which YouTube video is playing.

Your crate and the last record, side, track and position are saved in the browser.

---

## API keys (optional)

Add them with the 🔑 button at the top right of the crate.

| | Works without it | Better with it |
| --- | --- | --- |
| **YouTube Data API key** | Album search, LP info, albums whose YouTube Music playlist is linked on MusicBrainz, singles added by link | Finds the official audio track by track for most albums |
| **Discogs token** | Albums whose vinyl release is on MusicBrainz | Real LP layout, jacket and color for albums MusicBrainz lacks |

### Make a YouTube Data API key (free, about 5 minutes)

1. Sign in at https://console.cloud.google.com → project picker → **New project**.
2. **APIs & Services → Library** → search `YouTube Data API v3` → **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. (Recommended) Open the key → **Restrictions**:
   - Application restriction: **Websites** → add `http://localhost:8770/*`
   - API restriction: **YouTube Data API v3** only
5. In LP Room, click 🔑, paste the key, and click **Save**.

The free quota is 10,000 units a day. A YouTube search costs 100, and a track usually takes 1–3 searches.

- Found tracks are saved and never searched again, and **tracks that weren't found aren't searched again for 3 days**.
- The 🔑 box shows **how much this browser used today**. Once the quota is used up, LP Room stops asking until it resets at midnight Pacific time.
- To save quota, link albums with their **YouTube Music album link**; that uses no searches at all.

### Make a Discogs token (free, 1 minute)

1. Sign up or sign in at https://www.discogs.com.
2. Go to https://www.discogs.com/settings/developers → **Generate new token**.
3. In LP Room, click 🔑, paste it into the Discogs field, and click **Save**.

Saving it re-checks every `Virtual LP` in your crate on Discogs, and turns it into a real LP when a vinyl release exists.

### Where keys are stored

- Keys stay **only in this browser's localStorage**. There's no LP Room server; requests go straight from your browser to Google or Discogs, with the key in a request header, not the URL.
- Remove them any time with **Delete** in the 🔑 box.
- Sharing this folder never shares your keys; each person adds their own.

---

## How the audio is chosen

LP Room plays **only official recordings of the original**. If it isn't sure, it skips the track and tells you.

1. LP Room looks up the album's **official YouTube Music playlist** (`OLAK5uy_…`) automatically, without a key: the link on MusicBrainz, then a link you pasted, then [Wikidata](https://www.wikidata.org) (Wikipedia's open database). Many well-known albums connect right away this way, using no search quota.
2. Otherwise, with a key, LP Room looks for that official playlist. It's used only if the album title and artist match, and most videos belong to that artist.
3. Any track still missing is searched individually, and candidates are filtered:
   - **It must be the same artist.** If neither the channel (`Artist - Topic`, the official channel) nor the auto-generated description names the artist, the video is rejected even when the title matches. Alternate spellings and other-language names count.
   - Bonus points: `Topic` channels, "Provided to YouTube by …" (label-supplied audio), official / VEVO channels, "Official Audio".
   - A length close to the original scores higher; a very different length scores lower.
   - Words such as `cover`, `guitar`, `piano`, `live`, `remix` or `karaoke` reject a video, unless the original title has them too.
   - A title in another language (Just Another Day ↔ 그저 그런 날) is accepted only from the same artist's official audio, within ±2 s of the original length.
4. **Only when the original isn't on YouTube at all** (for example the original Studio Ghibli soundtracks), LP Room plays **another recording from the artist's own channel** (official channel or Topic), such as the composer's re-recording or concert version.
   - If the track titles exist only in another language (like Japanese), English titles are taken from the same album on iTunes.
   - The version closest in length wins; covers, edits, one-hour loops and medleys are still excluded.
   - These tracks show `≈` before the length in the track list and `Other recording · channel` under NOW PLAYING. Lengths differ, so the tonearm may be slightly off.
5. The `Audio · channel ✓` link under NOW PLAYING shows the video in use (✓ = official audio).

---

## Troubleshooting

| Symptom | Why / fix |
| --- | --- |
| `MusicBrainz is busy, retrying…` | The public database is busy and briefly refused the request. LP Room retries on its own; give it a few seconds. |
| A track is skipped | No official recording could be confirmed. Without a key, adding a YouTube API key usually helps. |
| No sound | Browsers need one click before they play audio. Click a record or ▶. Check the volume too. |
| No crackle | Make sure the crackle knob isn't at `Off` (0%). Crackle plays only while the needle is on the record. |
| The key box keeps opening | That album can't be played without a key. Add one or try another album. |
| Key error / quota exceeded | Delete and re-save the key, or wait for the daily reset. If the key is restricted, check `http://localhost:8770/*`. |
| `Virtual LP (no vinyl release found)` | MusicBrainz has no vinyl release. Add a Discogs token to search Discogs too. |
| Every track on an album is skipped | The album isn't on YouTube as official audio, and the artist's own channel has no other recording of it either. Covers and other people's uploads are never used. |
| Some videos won't play | The uploader blocked embedding. That track is skipped. |
| Reset the crate | Browser DevTools → Application → Local Storage → delete `lp-room:crate` and reload. |

---

## Good to know

- **For personal use only.** For the LP feel, the YouTube player is hidden and only its sound is used. YouTube's embed policy requires a visible player (at least 200×200), so don't run this page as a public website.
- All audio streams from YouTube; LP Room never stores or downloads it.
- Album and LP data come from [MusicBrainz](https://musicbrainz.org), the [Cover Art Archive](https://coverartarchive.org) and [Discogs](https://www.discogs.com); popularity from [ListenBrainz](https://listenbrainz.org); album playlists from [Wikidata](https://www.wikidata.org); song rankings from iTunes search. If something is wrong or missing, you can fix it there.

---

## Project layout (for tinkerers)

```
youtube-lp-turntable/
├─ start.command · start.sh · start.bat   launchers (serve web/ at localhost:8770)
├─ serve.py         local server (no stale cached files; relays public YouTube playlist feeds)
├─ start-lan.command · start-lan.bat     launch and share on your network
├─ web/                                   LP Room (plain HTML/CSS/JS, no build step)
│  ├─ index.html     page structure
│  ├─ style.css      design (turntable, crate, NOW PLAYING)
│  ├─ i18n.js        UI text (Korean / English): edit wording or add a language here
│  ├─ guide.js       the in-page guide (Guide button)
│  ├─ vinyl-fx.js    vinyl crackle (synthesized with Web Audio, no sample files)
│  └─ app.js         everything else
│                     · turntable engine (loading records, tonearm, side changes)
│                     · LP data from MusicBrainz / Cover Art Archive / Discogs
│                     · finding and verifying YouTube audio
│                     · crate and key settings
└─ lp-turntable/                          (extra) Chrome extension: a small turntable over YouTube
```

- No build tools or packages. Edit a file and reload.
- Data lives in the browser's `localStorage`: `lp-room:crate` (crate), `lp-room:settings` (settings and keys), `lp-room:last` (last position).
- The in-page guide's text is in `web/guide.js`.
- If you change the audio-matching rules, bump `matchVer` in `app.js` so existing albums are re-matched.

### Chrome extension (extra)

A separate tool that floats a small turntable over YouTube / YouTube Music while you listen there as usual.

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. **Load unpacked** → choose the `lp-turntable` folder.
3. Reload your YouTube tab and play music.

See [lp-turntable/README.md](lp-turntable/README.md).

---

## License

[MIT](LICENSE). Audio belongs to YouTube and its uploaders; album and LP data come from MusicBrainz, the Cover Art Archive and Discogs.
