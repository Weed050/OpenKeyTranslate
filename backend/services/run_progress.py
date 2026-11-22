
# backend/services/run_progress.py

"""
What a page run (OCR -> translation -> cleaning) is doing right now - the editor's progress panel instead of a static
"Processing, this can take a while..." for 10-60 s (the user asked what is happening on the backend, 13.11.2026).

Why a context variable and not a page_id passed down: the steps that know something worth showing sit deep inside
other modules (the slice loop of the OCR, the key pool waiting after a rate limit), and threading a page id through
all of them would change a dozen signatures for a display. `track(page_id)` marks the thread that runs the page
(the request's worker thread or the background job's thread - every call below happens inside it); `step` / `advance`
/ `note` called anywhere in that thread update that page's entry, and do nothing outside a tracked run (bubble edits,
the replay script, tests).

Only in memory: a run that ends (or the backend restarting) removes its entry; GET /pages/{id}/status returns it as
`progress` while it runs. Nothing here is logged or stored - it is a display, not research data.

Stopping the wait (since 2026-11-22): `cancel(page_id)` (POST /pages/{id}/run/cancel - "Skip translation" on the run
card, "Stop" while a page is retranslated) marks the run; the key pool checks `cancelled()` while it waits for an
answer or before a retry and raises base.TranslationCancelled. Only the translation stops - a new page keeps its OCR
result and its clean image, as after any translation failure. Gemini 3.8 Flash answered 503 "high demand" only after
1.5-4 minutes per try (22.11.2026), and the user could only watch.

One translation per page at a time, and how it ended (since 2026-11-22): a retranslation of the page or of one bubble
is tracked with exclusive=True - a second one while the first still waits gets RunBusy (409 in the router) instead of
two requests racing to write the page. The way a run ended stays for LAST_KEEP_S as `last(page_id)` (GET /status
`last_run`): an editor reloaded while the run went on (the user pressed F5 after a minute of "Translating...") follows
the run again and still learns why it failed - the HTTP answer went to the page that was closed.
"""

import contextvars
import threading
import time
from contextlib import contextmanager

STEPS = ("load", "ocr", "translate", "clean", "save")
"""Order of the steps of a page run; the editor names them (js/editor-progress.js)."""

LAST_KEEP_S = 600
"""How long (s) the outcome of a finished run is kept for GET /pages/{id}/status."""

_CURRENT: contextvars.ContextVar[int | None] = contextvars.ContextVar("okt_run_page", default=None)
_RUNS: dict[int, dict] = {}
_LAST: dict[int, dict] = {}
_LOCK = threading.Lock()


class RunBusy(RuntimeError):
    """An exclusive run was asked for a page that already has one going on; `kind` = what that one is."""

    def __init__(self, kind: str):
        super().__init__(f"This page is busy ({kind}).")
        self.kind = kind


def _error_info(e: BaseException) -> dict:
    """{"message", "kind", ...} of what ended a run - the key pool's own errors carry kind / keys / models."""
    info = getattr(e, "info", None)
    if callable(info):
        try:
            return dict(info())
        except Exception:                      # noqa: BLE001 - a display, never worth failing for
            pass
    return {"message": str(e) or type(e).__name__, "kind": None}


@contextmanager
def track(page_id: int, kind: str = "process", translate: bool = True, steps: list[str] | None = None,
          exclusive: bool = False, **extra):
    """
    Marks the current thread as running page `page_id` until the block ends. kind: "process" | "reocr" |
    "retranslate" | "bubble" (one bubble retranslated; extra bubble=<id>). translate=False (prefetch: OCR + cleaning
    only) leaves the translation step out of the list; `steps` = an own list (retranslate: ["translate"]).
    exclusive=True: raise RunBusy (before anything starts) when the page already has a run. `extra` = more fields of
    the snapshot. How the block ended is kept as last(page_id): an exception = {"ok": False, "error": info}, else
    {"ok": True} plus what the run noted with outcome().
    """
    now = time.time()
    steps = list(steps) if steps else [s for s in STEPS if translate or s != "translate"]
    with _LOCK:
        if exclusive and page_id in _RUNS:
            raise RunBusy(_RUNS[page_id]["kind"])
        _RUNS[page_id] = {"kind": kind, "steps": steps, "step": steps[0], "started": now, "step_started": now,
                          "done": None, "total": None, "detail": "", "detail_code": None, "detail_args": {},
                          "detail_started": now, "cancel": False, "outcome": {}, **extra}
        mine = _RUNS[page_id]
    token = _CURRENT.set(page_id)
    ended = {"ok": True}
    try:
        yield
    except BaseException as e:
        ended = {"ok": False, "error": _error_info(e)}
        raise
    finally:
        _CURRENT.reset(token)
        with _LOCK:
            if _RUNS.get(page_id) is mine:
                _RUNS.pop(page_id, None)
            _LAST[page_id] = {"kind": kind, "ended": time.time(), "cancelled": mine["cancel"],
                              **{k: mine[k] for k in extra}, **mine["outcome"], **ended}


def outcome(**fields) -> None:
    """What the run wants its last() record to say besides ok / error - e.g. a page run that kept its OCR result but
    not a translation: outcome(error=info). An exception that ends the block overrides it."""
    page_id = _CURRENT.get()
    if page_id is None:
        return
    with _LOCK:
        run = _RUNS.get(page_id)
        if run is not None:
            run["outcome"].update(fields)


def running(page_id: int) -> str | None:
    """The kind of the run going on for this page now, else None."""
    with _LOCK:
        run = _RUNS.get(page_id)
        return run["kind"] if run else None


def active() -> list[int]:
    """Pages with a run going on now (GET /projects/{id}/runs: the editor shows the OTHER pages that still translate)."""
    with _LOCK:
        return list(_RUNS)


def last(page_id: int) -> dict | None:
    """How the last run of this page ended ({"kind", "ended", "ok", "error"?, "cancelled", ...}) if it ended less
    than LAST_KEEP_S ago - while no run goes on."""
    with _LOCK:
        if page_id in _RUNS:
            return None
        rec = _LAST.get(page_id)
        if rec and time.time() - rec["ended"] > LAST_KEEP_S:
            _LAST.pop(page_id, None)
            rec = None
        return dict(rec) if rec else None


def _update(**fields) -> None:
    page_id = _CURRENT.get()
    if page_id is None:
        return
    with _LOCK:
        run = _RUNS.get(page_id)
        if run is not None:
            run.update(fields)


def step(name: str, detail: str = "", code: str | None = None, **args) -> None:
    """The run moved on to step `name` (one of STEPS); clears the counter of the step before. `code` + `args`: the
    detail line in a form the editor words in the user's language (js/editor-progress.js DETAILS); `detail` = the
    English text, used when the editor does not know the code."""
    now = time.time()
    _update(step=name, step_started=now, done=None, total=None, detail=detail, detail_code=code,
            detail_args=args, detail_started=now)


def advance(done: float, total: float, detail: str | None = None) -> None:
    """Progress inside the current step (e.g. rows of a webtoon strip read so far / its height)."""
    fields = {"done": float(done), "total": float(total)}
    if detail is not None:
        fields["detail"] = detail
    _update(**fields)


def note(detail: str, code: str | None = None, **args) -> None:
    """A line about what the step waits for right now (a key resting after its limit, a retry) - shown under it.
    code + args: see step(). The snapshot's detail_elapsed counts from here (how long this key is waited for)."""
    _update(detail=detail, detail_code=code, detail_args=args, detail_started=time.time())


def cancel(page_id: int) -> bool:
    """Ask the run of `page_id` to stop waiting for its translation. False when no run of that page is going on."""
    with _LOCK:
        run = _RUNS.get(page_id)
        if run is None:
            return False
        run["cancel"] = True
        return True


def cancelled() -> bool:
    """Whether the run of the current thread was asked to stop translating (False outside a tracked run)."""
    page_id = _CURRENT.get()
    if page_id is None:
        return False
    with _LOCK:
        run = _RUNS.get(page_id)
        return bool(run and run.get("cancel"))


def tracked() -> bool:
    """Whether the current thread runs a tracked page (only then can the translation be stopped)."""
    return _CURRENT.get() is not None


def snapshot(page_id: int) -> dict | None:
    """The running page's progress for GET /pages/{id}/status, or None when no run of this page is going on."""
    with _LOCK:
        run = _RUNS.get(page_id)
        if run is None:
            return None
        run = dict(run)
    now = time.time()
    run.pop("outcome", None)
    run["elapsed"] = round(now - run.pop("started"), 1)
    run["step_elapsed"] = round(now - run.pop("step_started"), 1)
    run["detail_elapsed"] = round(now - run.pop("detail_started"), 1)
    return run
