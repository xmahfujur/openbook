"""Immutable media only. Always authorize against PostgreSQL before a read."""

from collections import OrderedDict
from threading import Lock
from typing import Protocol


class ByteCache(Protocol):
    def get(self, key: str) -> bytes | None: ...
    def put(self, key: str, value: bytes) -> None: ...
    def discard(self, key: str) -> None: ...


class MemoryCache:
    def __init__(self):
        self.entries = OrderedDict()
        self.lock = Lock()

    def get(self, key):
        with self.lock:
            if key in self.entries:
                self.entries.move_to_end(key)
                return self.entries[key]

    def put(self, key, value):
        with self.lock:
            self.entries[key] = value
            self.entries.move_to_end(key)
            while (
                len(self.entries) > 64
                or sum(map(len, self.entries.values())) > 12 * 1024**2
            ):
                self.entries.popitem(last=False)

    def discard(self, key):
        with self.lock:
            self.entries.pop(key, None)


images: ByteCache = MemoryCache()
