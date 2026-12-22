"""Encrypted vault, opened only by the owner's own master password.

File layout: a random 256-bit data key encrypts all entries (names and values) with
AES-256-GCM. That data key is itself encrypted with a key derived from the master
password (scrypt). The password is never stored, so it cannot be shown again.

Optional recovery: a second copy of the data key, encrypted with a random 160-bit
recovery code. The code is shown once and never stored.
"""
import base64, json, os, re, secrets, time
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

IDLE_SECONDS = int(os.environ.get("KEYMAP_IDLE", "300"))
MIN_LENGTH = 10
FREE_TRIES = 5

N = 2 ** 17  # scrypt cost: ~128 MB and a fraction of a second per guess
b64 = lambda b: base64.b64encode(b).decode()
unb64 = base64.b64decode


class VaultError(RuntimeError):
    pass


class Locked(VaultError):
    pass


def _seal(key, data, label):
    nonce = secrets.token_bytes(12)
    return {"nonce": b64(nonce), "data": b64(AESGCM(key).encrypt(nonce, data, label))}


def _open(key, box, label):
    return AESGCM(key).decrypt(unb64(box["nonce"]), unb64(box["data"]), label)


def _derive(password, salt, n):
    return Scrypt(salt=salt, length=32, n=n, r=8, p=1).derive(password.encode())


def _clean(code):
    """Spaces, dashes and capitals don't matter, and look-alike digits are read as letters."""
    return re.sub(r"[^A-Z2-7]", "", str(code).upper().translate(str.maketrans("018", "OIB")))


class Vault:
    def __init__(self, path):
        self.path = Path(path)
        self._key = self._session = None
        self._last = 0.0
        self._fails, self._wait_until = 0, 0.0

    def exists(self):
        return self.path.exists()

    def _read(self):
        return json.loads(self.path.read_text())

    def _write(self, doc):
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(doc, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.path)

    def _wrap(self, password, key):
        if len(password) < MIN_LENGTH:
            raise VaultError(f"Use at least {MIN_LENGTH} characters")
        salt = secrets.token_bytes(16)
        return {"salt": b64(salt), "n": N, "key": _seal(_derive(password, salt, N), key, b"keymap-key")}

    def _check(self, password):
        return self._try(password, None, b"keymap-key", "Wrong master password")

    def _try(self, secret, part, label, message):
        """Returns the data key, or raises. Wrong guesses get slower and slower."""
        wait = self._wait_until - time.monotonic()
        if wait > 0:
            raise VaultError(f"Too many wrong tries. Wait {int(wait) + 1} s.")
        doc = self._read()
        doc = doc[part] if part else doc
        try:
            key = _open(_derive(secret, unb64(doc["salt"]), doc["n"]), doc["key"], label)
        except InvalidTag:
            self._fails += 1
            if self._fails >= FREE_TRIES:
                self._wait_until = time.monotonic() + min(30 * 2 ** (self._fails - FREE_TRIES), 3600)
            raise VaultError(message)
        self._fails = 0
        return key

    def _start(self, key):
        self._key, self._session, self._last = key, secrets.token_urlsafe(24), time.monotonic()
        return self._session

    def setup(self, password):
        if self.exists():
            raise VaultError("Vault already exists")
        key = AESGCM.generate_key(bit_length=256)
        self._write({"v": 1, **self._wrap(password, key), "entries": _seal(key, b"{}", b"keymap-entries")})
        return self._start(key)

    def unlock(self, password):
        return self._start(self._check(password))

    def lock(self):
        self._key = self._session = None

    def require(self, session, touch=True):
        if self._key and time.monotonic() - self._last > IDLE_SECONDS:
            self.lock()
        if not self._key or not session or not secrets.compare_digest(session.encode(), self._session.encode()):
            raise Locked("Locked")
        if touch:
            self._last = time.monotonic()

    def _entries(self):
        return json.loads(_open(self._key, self._read()["entries"], b"keymap-entries"))

    def _save(self, entries):
        self._write({**self._read(), "entries": _seal(self._key, json.dumps(entries).encode(), b"keymap-entries")})

    def names(self):
        return set(self._entries())

    def get(self, account):
        try:
            return self._entries()[account]
        except KeyError:
            raise VaultError("Not in vault")

    def set(self, account, value, password=None):
        """Adding is free while unlocked. Overwriting needs the master password again."""
        entries = self._entries()
        if account in entries:
            if not password:
                raise VaultError("Already in vault. Changing it needs your master password.")
            self._check(password)
        entries[account] = value
        self._save(entries)

    def delete(self, account, password):
        self._check(password or "")
        entries = self._entries()
        entries.pop(account, None)
        self._save(entries)

    def has_recovery(self):
        return self.exists() and "recovery" in self._read()

    def new_recovery_code(self, password):
        """Makes a new code and returns it. An older code stops working."""
        key = self._check(password or "")
        code = base64.b32encode(secrets.token_bytes(20)).decode()
        salt = secrets.token_bytes(16)
        self._write({**self._read(), "recovery": {"salt": b64(salt), "n": N,
            "key": _seal(_derive(code, salt, N), key, b"keymap-recovery")}})
        return "-".join(code[i:i + 4] for i in range(0, 32, 4))

    def recover(self, code, new):
        if not self.has_recovery():
            raise VaultError("No recovery code was made for this vault")
        if len(new) < MIN_LENGTH:
            raise VaultError(f"Use at least {MIN_LENGTH} characters")
        key = self._try(_clean(code), "recovery", b"keymap-recovery", "That recovery code is not right")
        self._write({**self._read(), **self._wrap(new, key)})
        return self._start(key)

    def change_password(self, old, new):
        key = self._check(old or "")
        self._write({**self._read(), **self._wrap(new, key)})
        return self._start(key)
