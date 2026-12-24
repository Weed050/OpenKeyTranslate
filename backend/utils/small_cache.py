# backend/utils/small_cache.py

"""
A small "last used" memory for results that are expensive to make and cheap to keep.

Why: Lettering asks for the layout of the whole page after every change (one bubble can move the automatic area of its
neighbour), and finding the inside of every bubble, trying the font sizes and drawing the letters took 0.1 s on a small
page and 7 s on a tall webtoon strip - each time, although only one bubble had changed. The callers
(utils/typesetting.py, services/render_service.py) put everything the result depends on into the key - for a file its
path, size and modification time - so a changed picture, font or text is simply another key and nothing has to be
cleared by hand.
"""

import threading
from collections import OrderedDict


class SmallCache:
    """At most `max_items` results; the least recently used one goes first. Safe to use from several threads."""

    def __init__(self, max_items: int):
        self.max_items = max_items
        self._items: OrderedDict = OrderedDict()
        self._lock = threading.Lock()

    def get_or_make(self, key, make):
        """The remembered result of `key`, or make() (which is then remembered - None too). An error is not kept."""
        with self._lock:
            if key in self._items:
                self._items.move_to_end(key)
                return self._items[key]
        value = make()                       # outside the lock: two threads may make it twice, but nobody waits
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self.max_items:
                self._items.popitem(last=False)
        return value

    def clear(self) -> None:
        with self._lock:
            self._items.clear()

    def __len__(self) -> int:
        return len(self._items)
