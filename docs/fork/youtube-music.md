# Music from YouTube Music

Songs don't belong in a video library. TA downloads them, and utunes, a
separate app that owns the music library, files them. TA keeps a record of what it downloaded, not
the songs.

## Who does what

| Step | Who |
|---|---|
| Find an artist on YouTube Music and list their albums, EPs and singles | TA |
| Read an album, a playlist or a song link; show what of it was downloaded before | TA |
| Say what the music library has already | utunes, asked by TA |
| Change the metadata before the songs are handed over (optional) | a person, in TA |
| Download the audio (YouTube's own AAC, not converted), check it's whole, write tags and cover | TA |
| Say that the metadata of an album is finished (optional, off by default): genre, library, what is missing | a person, in TA |
| Copy it into an ingest batch, scan it, prepare it (format `keep`) | utunes, asked by TA |
| Check the metadata on the Pending page, pick the library, approve it | a person, in utunes; for finished metadata utunes itself, asked by TA |
| **Land the batch** | **a person, in utunes** |
| Delete the copies in the handoff folder, note where each song landed | TA |

TA never lands a batch, and never writes to the music library or to the
music in the media server.

## States of an album

`MusicAlbum.status`; the API adds `stopped` for an album whose job was
stopped or cancelled.

| State | Meaning | Next |
|---|---|---|
| `downloading` | the `music_download` job is queued or running | `ready`, or `incomplete` after two attempts |
| `incomplete` | songs are missing; a person tries again, sends what is there or drops it | |
| `ready` | the folder is complete, utunes doesn't have it yet | `processing` |
| `processing` | utunes copies, scans, approves or prepares it | `review` |
| `review` | waits for a person in utunes: to approve and land it, or only to land it (`approval` is `approved`) | `landed`, `returned`; `processing` when finished metadata is sent again |
| `returned` | discarded in utunes, or utunes doesn't know it any more; TA still has its copies | a person sends or drops it; if the copies are gone, downloads it again |
| `landed` | done, TA's copies are deleted | |
| `removed` | dropped by a person, TA's copies are deleted | |

The beat task `music_poll` moves albums on every two minutes, and the
download job calls it when it's done. When utunes is down nothing changes
and the album says why.

## Finding an artist

`music.src.catalog` asks YouTube Music with `ytmusicapi`, without an account;
yt-dlp finds the same but returns ids without titles. It isn't an official
API: when YouTube changes its pages the search says so, and links go on
working, because they are read with yt-dlp. Answers are kept for ten
minutes. A release is marked when it's in the record: by its id, or, for a
single that YouTube lists without its playlist, by title, artist and size.

## What you have already

TA asks utunes (`query_metadata`, which the scope `music:ingest` includes)
whether the music library has an album, wherever it came from
(`music.src.library`). Releases of an artist get a badge, and a link shows
which albums of the library it is and which of its songs are there. Those
songs are left out of a download, like the ones that TA downloaded before;
`again` downloads them anyway.

- Names are compared without case, accents, signs, guests ("feat.") and
  editions ("Deluxe", "Remastered 2009"), and without the year: YouTube often
  has the year of another edition. Whatever else is in a name counts: a demo,
  a live or an acoustic version is another song. When in doubt a song is new,
  because one that is there twice is easier to notice than a missing one.
- "Miles Davis" is also "Miles Davis Quintet" and "Miles Davis & John
  Coltrane"; "Queen" isn't "Queen Latifah".
- A lone song, and those of a release with up to three, are looked for on all
  albums of the artist, except live ones. A live song isn't: the library
  can't tell which concert it is from. Playlists aren't looked up.
- The badge of a release has the number of songs of the library's largest
  album with that name, so an album is told from a single with its name.
- The page downloads exactly the songs that it showed (`songs`), even if
  utunes answers differently by then. The agent tool `add_music` says what it
  left out.
- utunes answers from its own copy of the library, and TA keeps the answer
  for ten minutes, so a new album can take a while to be seen. When utunes
  can't answer, TA says so and goes by its own record.

## Metadata

What is written into a song comes from three places, the first one counts:

1. what a person changed of the song (`MusicTrack.edits`);
2. what a person changed of the album (`MusicAlbum.edits`);
3. what YouTube says (`MusicTrack.tags`).

- An empty field is no change: YouTube's value stays.
- The year that an artist's list shows is sent along as a change: the songs
  themselves don't always have it.
- It can be changed before the download, while it runs, and while an album is
  `incomplete` or `returned`. From `ready` on utunes has the songs or is about
  to, and its own editor is the place.
- The changes are written into the files when they are handed over
  (`download.apply_edits`), so they can be made and undone without another
  download. Each song is changed in a hidden copy that then takes its place.
  File names stay as YouTube has them.
- A song that landed isn't changed any more, also when the rest of its album
  comes back.
- A playlist that gets an album name becomes one album: its songs are
  numbered in the order of the playlist, the album artist is "Various
  Artists" and the year is empty unless a person says otherwise. Different
  ones would make utunes file it in several folders.

## Finished metadata

Nothing lands in utunes until its metadata is approved, on its Pending page.
For an album whose metadata a person finished in TA this can be skipped: the
choice "Metadata is finished: skip Pending in utunes", with a library and a
genre from the lists of utunes. It is off for every album until it is chosen,
and off again when an album is added again. TA offers it when the operations
of utunes that its token may call include `approve_ingest_batch`. The agent
tools can't choose it.

With it, `music.src.approval` works between the scan and the preparation: TA
sends the tags of every song (`approve_ingest_batch`), all or nothing, and
utunes approves them. TA sends only what it knows: never an empty value, and
never a guess of utunes.

| utunes says | TA |
|---|---|
| approved | prepares the batch; a person lands it |
| a value is missing, a placeholder ("Audio Track") or only guessed; the version is too old; the library has several folders; a bad value; the token may not do it | gives up: the batch is prepared and waits on the Pending page as without the choice. The album says why, and a person can fill it in there, or in TA and send it again |
| a song was approved by a person | leaves that song and the library alone, sends the others |
| a song was changed since TA first read the batch | gives up: a person is at work there |
| a song was left out, landed or isn't in the batch | sends the others |
| busy, or the media server doesn't answer | tries again at the next poll; gives up after 30 times, about an hour |

- `MusicAlbum.approval` is set when it's done (`approved`) or given up
  (`given_up`), and a poll doesn't try again after that: what a person changes
  in utunes from then on stays. Only an answer from a person in TA begins
  anew, and not when the songs were changed in utunes since TA first read
  them: then they are finished there.
- utunes keeps a value that isn't sent. When it has a genre, a year or a disc
  that was taken away in TA, TA gives up and says so.
- When the answer of utunes gets lost, the next poll finds the songs approved
  and goes on.

## What must hold

- **No second batch.** Each handoff has a token (`ta-<hex>`) in its folder
  name and in the note of the batch. Before TA starts a batch it looks for
  that note, so a lost answer or a restart doesn't send an album twice.
- **Nothing half done is handed over.** Songs are written in a hidden folder
  (`.ta-…`, which utunes skips) and the folder is renamed when it's complete.
- **Nothing is deleted too early.** Copies go only when the batch with this
  token has landed and every song in the folder is accounted for: landed, left
  out by a person, or skipped by utunes as a duplicate. Otherwise the album is
  `returned` and its copies stay.
- **The record stays.** `MusicTrack.downloaded_at` is never cleared. It is in
  the backup zip (`music`) and a restore brings it back. A restore never
  deletes what is newer; to an album that was added again it only adds which
  songs were downloaded before.

## Setup

Environment only, so the token is never in the database, a backup or the API.

| Variable | |
|---|---|
| `TA_MUSIC_DIR` | handoff folder in TA's container. Outside every library of the media server |
| `TA_UTUNES_PATH` | the same folder as utunes sees it (default: `TA_MUSIC_DIR`). Mount it read-only there and list it in `UTUNES_INGEST_ROOTS` |
| `TA_UTUNES_URL` | where TA reaches utunes |
| `TA_UTUNES_WEB_URL` | where a browser reaches it (default: `TA_UTUNES_URL`) |
| `TA_UTUNES_TOKEN` | a utunes API token of an administrator with only `music:ingest`, or with `music:approve`, which includes it, to send finished metadata too |

The scopes of a token are fixed when it is made: for finished metadata make a
new one in utunes. The old one goes on working, without that choice. "Test
connection" in the settings says what the token can do.

Without the folder, the URL and the token the Music page says what is
missing, and nothing else changes.

## Known limits

- A song from a playlist, or a lone song of an album, has no track number:
  YouTube doesn't say it. utunes won't land it until a person enters one,
  there or before in TA. An
  album link has them all. When YouTube doesn't name the album either, utunes
  suggests the name of the handoff folder, with its token: change it there.
- What YouTube doesn't know before the download, such as the names of a lone
  song's album, can't be checked in the form of finished metadata; utunes asks
  for it then.
- A person who saves something on the Pending page before TA first reads the
  scanned batch (at most two minutes) isn't noticed: finished metadata
  replaces it, unless they approved it.
- Songs come as AAC at about 130 kbit/s, which is what YouTube offers without
  a Premium account.
- Music is added by hand. TA doesn't follow artists.
