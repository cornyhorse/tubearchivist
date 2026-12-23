"""
Functionality:
- how to reach utunes and where to hand songs over, from the environment
- the token is only ever sent to utunes, never returned, printed or logged

TA_MUSIC_DIR       the handoff folder as TA sees it; empty: feature off
TA_UTUNES_PATH     the same folder as utunes sees it, default the same path
TA_UTUNES_URL      utunes as TA reaches it
TA_UTUNES_WEB_URL  utunes as your browser reaches it, default TA_UTUNES_URL
TA_UTUNES_TOKEN    API token with the scope music:ingest, or music:approve to
                   send finished metadata as well
"""

import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class MusicSettings:
    """the environment, as one value"""

    folder: str
    utunes_path: str
    url: str
    web_url: str
    token: str = field(repr=False)

    @property
    def missing(self) -> list[str]:
        """names of the variables that still have to be set"""
        values = {
            "TA_MUSIC_DIR": self.folder,
            "TA_UTUNES_URL": self.url,
            "TA_UTUNES_TOKEN": self.token,
        }
        return [name for name, value in values.items() if not value]

    @property
    def ready(self) -> bool:
        """songs can be downloaded and handed over"""
        return not self.missing

    def batch_url(self, batch_id: int | None) -> str | None:
        """page of a batch in utunes, for the browser"""
        if not (batch_id and self.web_url):
            return None
        return f"{self.web_url}/ingest/{batch_id}/"

    def handoff(self, name: str) -> Path:
        """a folder of the handoff folder, as TA sees it"""
        return Path(self.folder) / name

    def as_utunes_sees(self, name: str) -> str:
        """the same folder, as utunes sees it"""
        return f"{self.utunes_path}/{name}"


def load() -> MusicSettings:
    """the current settings"""

    def read(name: str) -> str:
        return os.environ.get(name, "").strip()

    folder = read("TA_MUSIC_DIR").rstrip("/")
    url = read("TA_UTUNES_URL").rstrip("/")
    return MusicSettings(
        folder=folder,
        utunes_path=read("TA_UTUNES_PATH").rstrip("/") or folder,
        url=url,
        web_url=read("TA_UTUNES_WEB_URL").rstrip("/") or url,
        token=read("TA_UTUNES_TOKEN"),
    )
