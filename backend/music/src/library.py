"""
Functionality:
- ask utunes which albums and songs the music library has, wherever they
  came from
- compare names the way a person would: YouTube and a library rarely write
  them the same

utunes answers from its own copy of the library, which is a few minutes
old at most. When it can't answer, TA goes by its record alone and says so.
"""

import re
import time
import unicodedata
from collections import Counter

from common.src.ta_redis import RedisArchivist
from music.src.settings import load
from music.src.utunes import UtunesClient, UtunesError

CACHE_SECONDS = 10 * 60
# seconds for all questions of a lookup
PATIENCE = 8
# a failure isn't asked again at once: a person waits for every try
FAILED_SECONDS = 30
NOT_READ = "utunes hasn't read your library yet"
# a single is on an album with another name: its songs are looked for
FEW_SONGS = 3

# Whatever isn't known here stays in a name: a song that is downloaded twice
# is better than one that is left out because of its name.
EDITION = r"remaster(?:ed)?|deluxe|expanded|bonus|explicit|reissue|edition"
# after a dash or a colon these can be a title: "Star Wars: Legacy"
TAIL_EDITION = re.compile(rf"\b(?:{EDITION})\b")
PART_EDITION = re.compile(rf"\b(?:{EDITION}|legacy|anniversary)\b")
EDITION_WORDS = re.compile(
    rf"(?:\W|\b(?:{EDITION}|legacy|anniversary|version|tracks?|"
    r"digital(?:ly)?|super|special|collector'?s|original|mono|stereo|the|"
    r"\d{4}|\d+(?:st|[nr]d|th)|\d+\W?bit)\b)*"
)
# another recording is another song
RECORDING = re.compile(
    r"\b(?:live|concert|unplugged|sessions?|acoustic|instrumental|demos?|"
    r"(?:re)?mix(?:es)?|edit|version|karaoke|tour)\b"
)
# more than a name is said of a guest
GUEST_AND_MORE = re.compile(
    r"\d|\b(?:part|pt|dub|take|alternate|reprise|interlude|orchestral|"
    r"slowed|extended|rework|cappella)\b"
)
BRACKETS = re.compile(r"[(\[]([^()\[\]]*)[)\]]")
TAIL = re.compile(r"(?:\s[-–]|:)\s([^-–:]*)$")
GUEST = re.compile(r"(?:feat|ft|featuring)\b")
# up to the next bracket or dash
GUEST_NAME = re.compile(
    r"\s(?:feat|featuring)\b[^()\[\]]*?(?=\s[-–]\s|\s*[(\[]|$)"
)
# in half of all songs
SMALL_WORDS = {"the", "and", "of", "in", "on", "to", "for", "you", "my", "me"}

ENSEMBLE = re.compile(
    r"(?:big band|all stars|trio|quartet|quintet|sextet|septet|octet|nonet|"
    r"band|orchestra|ensemble|group)"
)
WITH_BAND = re.compile(r"and (?:the|his|her) ")
TOGETHER = re.compile(r"\s*(?:[,;&/]|\band\b|\bfeat\b\.?|\bwith\b)\s*")


def fold(name: str) -> str:
    """a name without what is written differently here and there"""
    text = unicodedata.normalize("NFKD", name.casefold())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"['’‘`´]", "", text).replace("&", " and ")
    text = re.sub(r"[\W_]+", " ", text).strip()
    # a name of signs only is compared as it is
    return re.sub(r"\bpt\b", "part", text) or name.casefold().strip()


def _is_name(guest: str) -> bool:
    return not (RECORDING.search(guest) or GUEST_AND_MORE.search(guest))


def _is_extra(part: str) -> bool:
    """an edition or a guest, and nothing that makes it another recording"""
    if GUEST.match(part):
        return _is_name(part)
    return bool(PART_EDITION.search(part) and EDITION_WORDS.fullmatch(part))


def _is_tail(part: str) -> bool:
    if part in ("ep", "single"):
        return True
    return bool(TAIL_EDITION.search(part) and EDITION_WORDS.fullmatch(part))


def _short(title: str) -> str:
    """the title of an album or a song without its edition and guests"""
    text = BRACKETS.sub(
        lambda found: "" if _is_extra(found[1]) else found[0],
        title.casefold().replace("’", "'"),
    ).strip()
    text = TAIL.sub(
        lambda found: "" if _is_tail(found[1].strip()) else found[0], text
    )
    text = GUEST_NAME.sub(
        lambda found: "" if _is_name(found[0]) else found[0], text
    )
    return text if text.strip() else title


def fold_title(title: str) -> str:
    """a title as it is compared"""
    return fold(_short(title))


def _search_word(title: str) -> str:
    """
    a word that finds the song, however the rest is written; utunes looks
    for accents as they are
    """
    words = [w for w in re.findall(r"\w+", _short(title)) if len(w) > 1]
    words = [word for word in words if word not in SMALL_WORDS] or words
    plain = [word for word in words if word.isascii()]
    return max(plain or words, key=len, default="")


def _is_together(names: str, name: str) -> bool:
    """ "John Coltrane" in "Miles Davis & John Coltrane"; one word like
    "Fire" can be a piece of another name"""
    parts = [fold(part) for part in TOGETHER.split(names.casefold())]
    return " " in name and name in parts


def same_artist(one: str, other: str) -> bool:
    """also "Miles Davis" and "Miles Davis Quintet", not "Queen Latifah" """
    (short, _), (long, names) = sorted(
        ((fold(name).removeprefix("the "), name) for name in (one, other)),
        key=lambda pair: len(pair[0]),
    )
    if not short or short == long:
        return bool(short)
    if long.startswith(f"{short} "):
        rest = long.removeprefix(f"{short} ")
        if WITH_BAND.match(rest):
            return True
        if " " in short and ENSEMBLE.fullmatch(rest):
            return True
    return _is_together(names, short)


def _row(item: dict) -> dict:
    """what is kept of an album or a song"""
    fields = item["fields"]
    names = [fields.get("album_artist"), *(fields.get("artist") or [])]
    return {
        "title": item["name"],
        "album": fields.get("album") or "",
        "artists": [name for name in names if name],
        "year": item.get("year"),
        "library": item.get("library_name") or "",
    }


class Library:
    """
    the questions of one lookup, with one end for all of them: a person
    waits. Answers are kept for 10 minutes; UtunesError without one
    """

    FAILED = "music:library:failed"

    def __init__(self) -> None:
        self.redis = RedisArchivist()
        self.end = time.monotonic() + PATIENCE

    def ask(self, key: str, filters: dict) -> list[dict]:
        """items of the library"""
        key = f"music:library:{key}"
        if answer := self.redis.get_message_dict(key):
            return answer["found"]
        if failed := self.redis.get_message_dict(self.FAILED):
            raise UtunesError(failed["error"])
        try:
            items = UtunesClient(load()).library(filters, self.end)
            if items is None:
                raise UtunesError(NOT_READ)
        except UtunesError as err:
            self.redis.set_message(
                self.FAILED, {"error": str(err)}, expire=FAILED_SECONDS
            )
            raise
        found = [_row(item) for item in items]
        self.redis.set_message(key, {"found": found}, expire=CACHE_SECONDS)
        return found

    def albums(self, artist: str) -> list[dict]:
        """the albums of an artist"""
        return _by(artist, self.ask("albums", {"item_types": ["MusicAlbum"]}))

    def songs(self, key: str, **filters) -> list[dict]:
        """songs, by anyone"""
        return self.ask(key, {"item_types": ["Audio"], **filters})


def _by(artist: str, items: list[dict]) -> list[dict]:
    return [
        item
        for item in items
        if any(same_artist(artist, name) for name in item["artists"])
    ]


def _asks_utunes() -> bool:
    config = load()
    return bool(config.url and config.token)


def _songs_on(library: Library, albums: list[dict]) -> list[dict]:
    """the songs of albums of the library"""
    songs = []
    for name in sorted({album["album"] or album["title"] for album in albums}):
        songs += library.songs(f"album:{name}", fields={"album": name})
    return songs


def _count_songs(library: Library, albums: list[dict]) -> dict[str, int]:
    """
    folded title -> songs of the largest album with it: not of a single and
    its album together, nor of the same album in two libraries
    """
    counts: Counter = Counter()
    # one question for each way that the artist is written, not each album
    for name in sorted({album["artists"][0] for album in albums}):
        songs = library.songs(f"artist:{name}", fields={"album_artist": name})
        counts.update((song["album"], song["library"]) for song in songs)
    most: dict[str, int] = {}
    for (album, _), count in counts.items():
        title = fold_title(album)
        most[title] = max(count, most.get(title, 0))
    return most


def mark_releases(artist: dict) -> None:
    """say of each release of an artist whether the library has it"""
    owned: set[str] = set()
    counts: dict[str, int] = {}
    artist["library_error"] = ""
    if _asks_utunes():
        library = Library()
        titles = {fold_title(r["title"]) for r in artist["releases"]}
        try:
            albums = [
                album
                for album in library.albums(artist["name"])
                if fold_title(album["title"]) in titles
            ]
            owned = {fold_title(album["title"]) for album in albums}
            counts = _count_songs(library, albums)
        except UtunesError as err:
            artist["library_error"] = str(err)
    for release in artist["releases"]:
        title = fold_title(release["title"])
        release["in_library"] = title in owned
        release["library_songs"] = counts.get(title, 0)


def _find_song(library: Library, listing: dict, title: str) -> list[dict]:
    """
    a song on any album of the artist. Not one that is played live or
    otherwise: only the album says so often, and which one it is can't be
    told
    """
    word = _search_word(title)
    if not word or _is_recording(listing["title"], title):
        return []
    return [
        song
        for song in _by(
            listing["artist"], library.songs(f"song:{word}", search=word)
        )
        if fold_title(song["title"]) == fold_title(title)
        and not _is_recording(song["album"])
    ]


def _is_recording(*titles: str) -> bool:
    return any(RECORDING.search(title.casefold()) for title in titles)


def _find(listing: dict) -> tuple[list[dict], list[dict]]:
    """the albums and the songs of the library that a listing may be"""
    library = Library()
    albums: list[dict] = []
    if listing["kind"] == "album":
        title = fold_title(listing["title"])
        albums = [
            album
            for album in library.albums(listing["artist"])
            if fold_title(album["title"]) == title
        ]
    songs = _by(listing["artist"], _songs_on(library, albums))
    if len(listing["tracks"]) <= FEW_SONGS:
        for track in listing["tracks"]:
            songs += _find_song(library, listing, track["title"])
    return albums, songs


def _where(albums: list[dict], songs: list[dict]) -> list[dict]:
    """the albums, and those that the songs are on, each of them once"""
    named = {fold(album["title"]) for album in albums}
    shown = {}
    for item in [
        *albums,
        *(s for s in songs if s["album"] and fold(s["album"]) not in named),
    ]:
        row = {
            "title": item["album"] or item["title"],
            "artist": item["artists"][0],
            "year": item["year"],
            "library": item["library"],
        }
        shown.setdefault(tuple(row.values()), row)
    return list(shown.values())


def look_up(listing: dict, ask: bool = True) -> dict:
    """
    albums: where the library has it; songs: the ids of its songs that the
    library has. A playlist isn't looked up: its songs are from everywhere
    ask: False when the answer isn't used
    """
    nothing = {"albums": [], "songs": set(), "error": ""}
    if not ask or listing["kind"] == "playlist" or not _asks_utunes():
        return nothing
    try:
        albums, songs = _find(listing)
    except UtunesError as err:
        return {**nothing, "error": str(err)}
    titles = {fold_title(song["title"]) for song in songs}
    return {
        "albums": _where(albums, songs),
        "songs": {
            track["youtube_id"]
            for track in listing["tracks"]
            if fold_title(track["title"]) in titles
        },
        "error": "",
    }
