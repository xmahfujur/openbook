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
        if len(value) > 256 * 1024:
            return
        with self.lock:
            self.entries[key] = value
            if len(self.entries) > 24:
                self.entries.popitem(last=False)

    def discard(self, key):
        with self.lock:
            self.entries.pop(key, None)


images: ByteCache = MemoryCache()
