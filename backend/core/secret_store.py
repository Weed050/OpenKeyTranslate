
# backend/core/secret_store.py

"""
API keys at rest: encrypted for this Windows account in settings.json, sealed with a password in a backup.

Why: settings.json held the keys as plain text. The file itself is reasonably safe (in %APPDATA%, only this Windows
account can open it), but copies of it travel - settings.json.bak, legacy_settings.json*.bak, a backup zip, and once a
docs build that printed the settings (July 2026, a Groq key became public that way). Hashing is no option: unlike a
password, which is only compared, the key itself has to be sent to the provider. So the stored value is encrypted:

  - settings.json: "dpapi1:" + base64 of a Windows DPAPI blob (CryptProtectData, user scope, called through ctypes -
    part of Windows, nothing to install, no password to type). Windows derives the encryption key from the account's
    password, so a copied file is useless on another computer or under another account. Written only through
    core.config.save_settings (protect_keys on everything it saves - no code path can store a plain key), read only by
    services.providers.pool_entries (reveal): the pool, the clients, Test and Models get the plain key in memory, as
    before. A value that cannot be decrypted here (settings copied from another computer / account, Windows
    reinstalled, the password reset by an administrator) is reported as "paste it again" and never sent.
  - a backup zip: the keys (and backend/.env) in one file sealed with a password the user types at the export and
    again at the import (seal / unseal: scrypt -> AES-256-GCM). DPAPI blobs cannot go there - the other computer
    could not open them.

What this does NOT protect against, written down so nobody expects it: a program running as this Windows user can ask
DPAPI exactly like the app does (that is how password stealers read browser passwords), and without a password on the
Windows account the blobs only stop someone who copies the file elsewhere. What really caps the damage of a leaked key
is set at the provider (a Google project without billing, a credit limit per key).

Not Windows (development on Linux / macOS): there is no DPAPI, keys stay plain text as before (protect() hands the
value back unchanged; the file permissions are the protection there).
"""

import base64
import json
import os
import threading
import unicodedata

PREFIX = "dpapi1:"
"""Start of an encrypted value in settings.json ("dpapi1:" + base64 of the DPAPI blob)."""
MIN_PASSWORD = 8
"""Shortest password accepted for a backup's sealed keys."""

# Extra input of every DPAPI call ("optional entropy"): not a secret (the code is public), it only keeps a tool that
# decrypts every DPAPI blob of the account without arguments from reading these ones. Changing it = a new PREFIX.
_ENTROPY = b"OpenKeyTranslate API key"
_UI_FORBIDDEN = 0x1                 # CRYPTPROTECT_UI_FORBIDDEN: never a Windows prompt (the backend has no window)

_api = None                         # (ctypes, crypt32, kernel32, DataBlob) once loaded; False = no DPAPI here
_warned: set[str] = set()
_lock = threading.Lock()


def _warn_once(message: str) -> None:
    with _lock:
        if message in _warned:
            return
        _warned.add(message)
    print(message)


def _load():
    """crypt32 through ctypes, loaded once. None when this is not Windows (or the library cannot be loaded)."""
    global _api
    if _api is None:
        api = False
        if os.name == "nt":
            try:
                import ctypes
                from ctypes import wintypes

                class DataBlob(ctypes.Structure):
                    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.c_void_p)]

                crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
                kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
                blob_p = ctypes.POINTER(DataBlob)
                for fn in (crypt32.CryptProtectData, crypt32.CryptUnprotectData):
                    fn.argtypes = [blob_p, ctypes.c_void_p, blob_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD,
                                   blob_p]
                    fn.restype = wintypes.BOOL
                kernel32.LocalFree.argtypes = [ctypes.c_void_p]
                kernel32.LocalFree.restype = ctypes.c_void_p
                api = (ctypes, crypt32, kernel32, DataBlob)
            except (OSError, AttributeError) as e:
                _warn_once(f"[KEYS] Windows DPAPI could not be loaded ({e}) - API keys are stored as plain text")
        _api = api
    return _api or None


def available() -> bool:
    """True when keys are encrypted on this computer (Windows DPAPI is there)."""
    return _load() is not None


def _dpapi(function: str, data: bytes) -> bytes:
    """One CryptProtectData / CryptUnprotectData call. OSError (with .winerror) when Windows refuses."""
    ctypes, crypt32, kernel32, DataBlob = _load()
    buf_in = ctypes.create_string_buffer(data, len(data))
    buf_entropy = ctypes.create_string_buffer(_ENTROPY, len(_ENTROPY))
    blob_in = DataBlob(len(data), ctypes.cast(buf_in, ctypes.c_void_p))
    blob_entropy = DataBlob(len(_ENTROPY), ctypes.cast(buf_entropy, ctypes.c_void_p))
    out = DataBlob()
    if not getattr(crypt32, function)(ctypes.byref(blob_in), None, ctypes.byref(blob_entropy), None, None,
                                      _UI_FORBIDDEN, ctypes.byref(out)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        ctypes.memset(out.pbData, 0, out.cbData)        # Windows' copy of the result - not left in freed memory
        kernel32.LocalFree(out.pbData)


def is_protected(value) -> bool:
    """True for a value encrypted by protect() (it starts with PREFIX)."""
    return isinstance(value, str) and value.startswith(PREFIX)


def protect(value: str) -> str:
    """
    Plain key -> "dpapi1:...". An empty or already encrypted value comes back unchanged; so does the plain value when
    there is no DPAPI or Windows refuses (the app works as before, a warning says why).
    """
    if not isinstance(value, str) or not value or is_protected(value) or not available():
        return value
    try:
        blob = _dpapi("CryptProtectData", value.encode("utf-8"))
    except OSError as e:
        _warn_once(f"[KEYS] WARNING Windows could not encrypt an API key (error {e.winerror}) - it is stored as "
                   f"plain text")
        return value
    return PREFIX + base64.b64encode(blob).decode("ascii")


def reveal(value) -> str | None:
    """
    Stored value -> the plain key. '' stays '', a plain value (older settings, not Windows) comes back as it is.
    None = encrypted, but not for this Windows account / computer (or damaged): the user has to paste it again.
    """
    if not value:
        return ""
    if not isinstance(value, str):
        return None
    if not is_protected(value):
        return value
    try:
        blob = base64.b64decode(value[len(PREFIX):], validate=True)
    except ValueError:
        return None
    if not blob or not available():
        return None
    try:
        return _dpapi("CryptUnprotectData", blob).decode("utf-8")
    except (OSError, UnicodeDecodeError) as e:
        _warn_once(f"[KEYS] a saved API key cannot be decrypted on this Windows account (error "
                   f"{getattr(e, 'winerror', '') or type(e).__name__}) - it has to be pasted again in Settings")
        return None


def protect_keys(settings) -> bool:
    """
    Encrypt every plain API key of a settings dict IN PLACE: providers.<name>.keys[].api_key, and the single
    providers.<name>.api_key of settings from before the key pool (old .bak copies have that shape).
    :return: True if anything changed.
    """
    if not isinstance(settings, dict) or not isinstance(settings.get("providers"), dict):
        return False
    changed = False
    for provider in settings["providers"].values():
        if not isinstance(provider, dict):
            continue
        holders = [k for k in (provider.get("keys") or []) if isinstance(k, dict)] if isinstance(
            provider.get("keys"), list) else []
        if "api_key" in provider:
            holders.append(provider)
        for holder in holders:
            value = holder.get("api_key")
            if isinstance(value, str) and value.strip() and not is_protected(value):
                protected = protect(value.strip())
                if protected != value:
                    holder["api_key"] = protected
                    changed = True
    return changed


# ---------------------------------------------------------------- password-sealed data (the keys in a backup zip)

SEAL_FORMAT = "okt-sealed"
_SCRYPT_N, _SCRYPT_R, _SCRYPT_P = 2 ** 17, 8, 1   # OWASP's minimum for scrypt: 128 MiB, ~0.6 s here (15.12.2026)
_SCRYPT_MAX_MEM = 256 * 1024 * 1024               # a sealed file asking for more is refused: a made-up zip must not
                                                  # make the import allocate gigabytes


class WrongPassword(ValueError):
    """The password does not open this sealed data (or the data was changed after sealing)."""


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _scrypt_memory(n: int, r: int, p: int) -> int:
    return 128 * r * (n + p + 2)                      # what OpenSSL's scrypt allocates (its maxmem check)


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    import hashlib
    secret = unicodedata.normalize("NFC", password or "").encode("utf-8")   # "ż" typed composed or not: one password
    return hashlib.scrypt(secret, salt=salt, n=n, r=r, p=p, maxmem=_scrypt_memory(n, r, p) + (1 << 20), dklen=32)


def _aad(head: dict) -> bytes:
    """The header is authenticated with the data: its parameters cannot be swapped without the tag failing."""
    return json.dumps(head, sort_keys=True, separators=(",", ":")).encode("utf-8")


def seal(data, password: str, *, n: int | None = None) -> dict:
    """
    JSON-able data -> an envelope (a JSON-able dict) that only the password opens: scrypt (fresh 16-byte salt) ->
    256-bit key -> AES-256-GCM (fresh 12-byte nonce), the header bound in as associated data. The scrypt cost `n`
    (default _SCRYPT_N, read at call time) is lowered only by the tests; the envelope records it.
    """
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if len(password or "") < MIN_PASSWORD:
        raise ValueError(f"the password needs at least {MIN_PASSWORD} characters")
    n = n or _SCRYPT_N
    head = {"format": SEAL_FORMAT, "version": 1, "kdf": "scrypt", "n": n, "r": _SCRYPT_R, "p": _SCRYPT_P,
            "cipher": "AES-256-GCM"}
    salt, nonce = os.urandom(16), os.urandom(12)
    key = _derive(password, salt, n, _SCRYPT_R, _SCRYPT_P)
    body = AESGCM(key).encrypt(nonce, json.dumps(data, ensure_ascii=False).encode("utf-8"), _aad(head))
    return {**head, "salt": _b64(salt), "nonce": _b64(nonce), "data": _b64(body)}


def unseal(envelope, password: str):
    """
    Envelope of seal() + the password -> the data. WrongPassword when the password (or the envelope) is wrong,
    ValueError when it is no sealed data of this app or asks for an unreasonable amount of work.
    """
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    try:
        head = {k: envelope[k] for k in ("format", "version", "kdf", "n", "r", "p", "cipher")}
        salt, nonce, body = (base64.b64decode(envelope[k], validate=True) for k in ("salt", "nonce", "data"))
    except (KeyError, TypeError, ValueError):
        raise ValueError("not sealed data of OpenKeyTranslate") from None
    if (head["format"], head["version"], head["kdf"], head["cipher"]) != (SEAL_FORMAT, 1, "scrypt", "AES-256-GCM"):
        raise ValueError("sealed data of an unknown kind")
    n, r, p = head["n"], head["r"], head["p"]
    if (not all(type(v) is int for v in (n, r, p)) or n < 2 or n & (n - 1) or not 1 <= r <= 32 or not 1 <= p <= 16
            or _scrypt_memory(n, r, p) > _SCRYPT_MAX_MEM or len(salt) < 16 or len(nonce) != 12):
        raise ValueError("sealed data with parameters out of range")
    key = _derive(password, salt, n, r, p)
    try:
        plain = AESGCM(key).decrypt(nonce, body, _aad(head))
    except InvalidTag:
        raise WrongPassword("wrong password (or the sealed data was changed)") from None
    return json.loads(plain.decode("utf-8"))
