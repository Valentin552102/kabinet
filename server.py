"""Loopback cabinet server. For remote access, terminate HTTPS at a reverse proxy."""
import argparse
import getpass
import hashlib
import hmac
from html import escape
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import sqlite3
from threading import BoundedSemaphore, Lock
from time import time
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
ASSETS = set("""style.css app.js agreements.js calendar.js qr.js requisites.js
                router.js practice.js order-batches.js memory.js settings.js account-ui.js docx.js forms.js
                brand-mark.png kabinet-192.png kabinet-512.png kabinet.webmanifest""".split())
KEYS = {"jarvis-todo-v1", "jarvis-agreements-v1", "jarvis-requisites-v1",
        "jarvis-practice-v1", "jarvis-cabinet-appearance", "jarvis-cal-mode"}
LIMIT = 6 * 1024 * 1024
LOGIN_LIMIT = 4096
SESSION_SECONDS = 12 * 3600
PASSWORD_WORKERS = BoundedSemaphore(2)
LOGIN_LOCK = Lock()
ATTEMPTS = {}
SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    salt BLOB NOT NULL, password_hash BLOB NOT NULL, admin INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    csrf TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cabinets (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id),
    revision INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}'
);
"""


class RequestError(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def connect(path):
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def password_hash(password, salt):
    if not PASSWORD_WORKERS.acquire(blocking=False):
        raise RequestError(429, "Сервер занят. Попробуйте позже.")
    try:
        return hashlib.scrypt(password.encode(), salt=salt, n=2**17, r=8, p=1, maxmem=192 * 1024 * 1024)
    finally:
        PASSWORD_WORKERS.release()


def create_account(db, login, name, password, days=None, admin=False):
    login = login.strip().lower() if isinstance(login, str) else ""
    name = name.strip() if isinstance(name, str) else ""
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.@-]{2,63}", login):
        raise RequestError(400, "Логин от 3 до 64 символов. Используйте латиницу, цифры или . _ @ -")
    if not 1 <= len(name) <= 100 or not isinstance(password, str) or not 12 <= len(password) <= 128:
        raise RequestError(400, "Укажите имя и пароль длиной от 12 до 128 символов.")
    if not admin and (type(days) is not int or days not in (7, 30, 365)):
        raise RequestError(400, "Выберите срок доступа.")
    ident = secrets.token_hex(16)
    salt = secrets.token_bytes(16)
    digest = password_hash(password, salt)
    expires = None if admin else int(time()) + days * 86400
    try:
        db.execute("INSERT INTO accounts (id,login,name,salt,password_hash,admin,expires_at) VALUES (?,?,?,?,?,?,?)",
                   (ident, login, name, salt, digest, admin, expires))
        db.execute("INSERT INTO cabinets (account_id) VALUES (?)", (ident,))
    except sqlite3.IntegrityError as exc:
        raise RequestError(409, "Логин уже занят.") from exc


def usable(user, now):
    return bool(user and user["active"] and (user["expires_at"] is None or user["expires_at"] > now))


def account_fields(user):
    return {**{k: user[k] for k in ("id", "login", "name", "admin", "expires_at", "last_login")},
            "active": usable(user, int(time()))}


def permit_attempt(ip, login, now):
    with LOGIN_LOCK:
        for key, (_, start) in list(ATTEMPTS.items()):
            if now - start >= 300:
                del ATTEMPTS[key]
        by_ip = ("ip", ip)
        by_login = ("login", login)
        if len(ATTEMPTS) >= 2048 or any(ATTEMPTS.get(k, (0, now))[0] >= limit
            for k, limit in ((by_ip, 30), (by_login, 8))):
            raise RequestError(429, "Слишком много попыток. Подождите несколько минут.")
        for k in (by_ip, by_login):
            count, start = ATTEMPTS.get(k, (0, now))
            ATTEMPTS[k] = (count + 1, start)


class CabinetHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def log_message(self, *_):
        pass

    def reply(self, code, body=b"", kind="text/plain; charset=utf-8", **headers):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        if self.server.secure:
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def json(self, code, body):
        self.reply(code, json.dumps(body, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def file(self, name):
        kind = "application/manifest+json" if name.endswith(".webmanifest") else mimetypes.guess_type(name)[0]
        kind = kind or "application/octet-stream"
        if kind.startswith("text/") or kind in ("application/javascript", "application/manifest+json"):
            kind += "; charset=utf-8"
        self.reply(200, (ROOT / name).read_bytes(), kind)

    def read_body(self, limit, media):
        if self.headers.get_content_type() != media:
            raise RequestError(415, "Неподдерживаемый формат.")
        length = self.headers.get("Content-Length", "")
        if not length.isdigit() or not 0 < int(length) <= limit:
            raise RequestError(413, "Запрос пуст или превышает допустимый размер.")
        return self.rfile.read(int(length)).decode()

    def token(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        return cookie[self.server.cookie].value if self.server.cookie in cookie else ""

    def session(self, db):
        token = self.token()
        if not re.fullmatch(r"[\w-]{40,64}", token):
            return None
        row = db.execute("""
          SELECT a.*, s.csrf, s.token_hash, s.expires_at AS session_end
          FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=?
        """, (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
        now = int(time())
        return row if usable(row, now) and row["session_end"] > now else None

    def cookie_value(self, token, age):
        secure = "; Secure" if self.server.secure else ""
        return f"{self.server.cookie}={token}; Path=/; Max-Age={age}; HttpOnly; SameSite=Strict{secure}"

    def login(self, db, form):
        now = int(time())
        login = form.get("login", [""])[0].strip().lower()[:64]
        password = form.get("password", [""])[0]
        if not 1 <= len(password) <= 128:
            raise RequestError(400, "Проверьте данные входа.")
        permit_attempt(self.client_address[0], login, now)
        user = db.execute("SELECT * FROM accounts WHERE login=?", (login,)).fetchone()
        digest = password_hash(password, user["salt"] if user else bytes(16))
        if not hmac.compare_digest(digest, user["password_hash"] if user else bytes(64)) or not usable(user, now):
            raise RequestError(401, "Логин, пароль или срок доступа не подтверждены.")
        token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
        db.execute("INSERT INTO sessions VALUES (?,?,?,?)",
                   (hashlib.sha256(token.encode()).hexdigest(), user["id"], secrets.token_urlsafe(24), now + SESSION_SECONDS))
        db.execute("UPDATE accounts SET last_login=? WHERE id=?", (now, user["id"]))
        db.commit()
        self.reply(303, Location="/", Set_Cookie=self.cookie_value(token, SESSION_SECONDS))

    def index(self, db, user):
        workspace = db.execute("SELECT revision,data FROM cabinets WHERE account_id=?", (user["id"],)).fetchone()
        context = json.dumps({"account": account_fields(user), "csrf": user["csrf"],
                              "revision": workspace["revision"], "data": json.loads(workspace["data"])})
        context = context.replace("<", "\\u003c")
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        html = html.replace('<script id="accountContext" type="application/json">null</script>',
                            '<script id="accountContext" type="application/json">' + context + "</script>", 1)
        # Local config belongs to the desktop owner and is never served to accounts.
        html = html.replace('<script src="config.local.js"></script>', "")
        self.reply(200, html.encode(), "text/html; charset=utf-8")

    def get(self, path, db):
        if path[1:] in ASSETS:
            self.file(path[1:])
            return
        if path == "/login":
            self.file("login.html")
            return
        user = self.session(db)
        if path in ("/", "/index.html"):
            if user:
                self.index(db, user)
            else:
                self.reply(303, Location="/login")
            return
        if path == "/api/access":
            if not user or not user["admin"]:
                raise RequestError(403, "Реестр доступен администратору.")
            rows = db.execute("SELECT * FROM accounts ORDER BY admin DESC, login").fetchall()
            self.json(200, [account_fields(row) for row in rows])
            return
        raise RequestError(404, "Страница не найдена.")

    def mutate(self, path, db):
        if self.headers.get("Origin") != self.server.origin:
            raise RequestError(403, "Источник запроса не совпадает с адресом кабинета.")
        if self.command == "POST" and path == "/login":
            self.login(db, parse_qs(self.read_body(LOGIN_LIMIT, "application/x-www-form-urlencoded"), max_num_fields=4))
            return
        user = self.session(db)
        if not user:
            raise RequestError(401, "Войдите в аккаунт.")
        logout = self.command == "POST" and path == "/logout"
        if logout:
            form = parse_qs(self.read_body(LOGIN_LIMIT, "application/x-www-form-urlencoded"), max_num_fields=4)
            csrf = form.get("csrf", [""])[0]
        else:
            csrf = self.headers.get("X-CSRF-Token", "")
        if not hmac.compare_digest(csrf.encode(), user["csrf"].encode()):
            raise RequestError(403, "Запрос не подтверждён.")
        if logout:
            db.execute("DELETE FROM sessions WHERE token_hash=?", (user["token_hash"],))
            db.commit()
            self.reply(303, Location="/login", Set_Cookie=self.cookie_value("", 0))
            return
        payload = json.loads(self.read_body(LIMIT if path == "/api/data" else LOGIN_LIMIT, "application/json"))
        if not isinstance(payload, dict):
            raise RequestError(400, "Некорректные данные.")
        if self.command == "PUT" and path == "/api/data":
            data, revision = payload.get("data"), payload.get("revision")
            if not isinstance(data, dict) or type(revision) is not int or not set(data) <= KEYS or not all(isinstance(v, str) for v in data.values()):
                raise RequestError(400, "Некорректный формат кабинета.")
            for key, value in data.items():
                if key == "jarvis-cal-mode":
                    if value not in ("month", "year"):
                        raise RequestError(400, "Некорректный режим календаря.")
                elif not isinstance(json.loads(value), dict):
                    raise RequestError(400, "Некорректные данные раздела.")
            changed = db.execute("UPDATE cabinets SET data=?,revision=revision+1 WHERE account_id=? AND revision=?",
                                 (json.dumps(data, ensure_ascii=False), user["id"], revision))
            if not changed.rowcount:
                raise RequestError(409, "Кабинет изменён в другом сеансе.")
            db.commit()
            self.json(200, {"revision": revision + 1})
            return
        if self.command == "POST" and path == "/api/password":
            old, new = payload.get("old"), payload.get("new")
            if not isinstance(old, str) or not 1 <= len(old) <= 128 or not isinstance(new, str) or not 12 <= len(new) <= 128:
                raise RequestError(400, "Укажите текущий пароль и новый длиной от 12 до 128 символов.")
            if old == new:
                raise RequestError(400, "Выберите новый пароль.")
            permit_attempt(self.client_address[0], f"change:{user['login']}", int(time()))
            if not hmac.compare_digest(password_hash(old, user["salt"]), user["password_hash"]):
                raise RequestError(403, "Текущий пароль не совпадает.")
            salt = secrets.token_bytes(16)
            digest = password_hash(new, salt)
            changed = db.execute("UPDATE accounts SET salt=?,password_hash=? WHERE id=? AND password_hash=?",
                                 (salt, digest, user["id"], user["password_hash"]))
            if not changed.rowcount:
                raise RequestError(409, "Пароль уже менялся в другом сеансе.")
            db.execute("DELETE FROM sessions WHERE account_id=? AND token_hash<>?", (user["id"], user["token_hash"]))
            db.commit()
            self.json(200, {"ok": True})
            return
        if not user["admin"]:
            raise RequestError(403, "Действие доступно администратору.")
        if self.command == "POST" and path == "/api/access":
            create_account(db, payload.get("login"), payload.get("name"), payload.get("password"), payload.get("days"))
        elif self.command == "POST" and path == "/api/access/change":
            ident, days = payload.get("id"), payload.get("days")
            if not isinstance(ident, str) or type(days) is not int or days not in (0, 7, 30, 365):
                raise RequestError(400, "Некорректный срок или аккаунт.")
            target = db.execute("SELECT * FROM accounts WHERE id=? AND admin=0", (ident,)).fetchone()
            if not target:
                raise RequestError(404, "Аккаунт не найден.")
            if days:
                end = max(int(time()), target["expires_at"] or 0) if target["active"] else int(time())
                db.execute("UPDATE accounts SET active=1, expires_at=? WHERE id=?", (end + days * 86400, ident))
            else:
                db.execute("UPDATE accounts SET active=0 WHERE id=?", (ident,))
                db.execute("DELETE FROM sessions WHERE account_id=?", (ident,))
        else:
            raise RequestError(404, "Действие не найдено.")
        db.commit()
        self.json(200, {"ok": True})

    def dispatch(self):
        path = urlsplit(self.path).path
        try:
            if self.headers.get("Host") != self.server.host_header:
                raise RequestError(400, "Неверный адрес кабинета.")
            db = connect(self.server.db_path)
            try:
                with db:
                    if self.command == "GET":
                        self.get(path, db)
                    else:
                        self.mutate(path, db)
            finally:
                db.close()
        except RequestError as exc:
            if path.startswith("/api/"):
                self.json(exc.code, {"error": str(exc)})
            elif path == "/login":
                page = (ROOT / "login.html").read_text(encoding="utf-8")
                page = page.replace("<!-- login-message -->", f'<p class="form-error" role="alert">{escape(str(exc))}</p>', 1)
                self.reply(exc.code, page.encode(), "text/html; charset=utf-8")
            else:
                self.reply(exc.code, str(exc).encode())
        except (ValueError, TypeError, OverflowError):
            self.json(400, {"error": "Запрос не прошёл проверку."})
        except sqlite3.Error:
            self.json(503, {"error": "Хранилище временно недоступно."})

    do_GET = dispatch
    do_POST = dispatch
    do_PUT = dispatch


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--port", type=int, default=18742)
    parser.add_argument("--origin", help="HTTPS origin behind a reverse proxy")
    parser.add_argument("--create-admin", metavar="LOGIN")
    args = parser.parse_args()
    if ROOT == args.db.resolve().parent or ROOT in args.db.resolve().parents:
        parser.error("Храните базу вне папки проекта.")
    origin = args.origin or f"http://127.0.0.1:{args.port}"
    parts = urlsplit(origin)
    if args.origin and (parts.scheme != "https" or not parts.hostname or parts.path or parts.query or parts.fragment or parts.username):
        parser.error("Укажите точный HTTPS origin без пути.")
    args.db.parent.mkdir(parents=True, exist_ok=True)
    db = connect(args.db)
    with db:
        db.executescript(SCHEMA)
        if args.create_admin:
            first = getpass.getpass("Пароль администратора: ")
            if first != getpass.getpass("Повторите пароль: "):
                parser.error("Пароли не совпали.")
            try:
                create_account(db, args.create_admin, "Администратор", first, admin=True)
            except RequestError as exc:
                parser.error(str(exc))
    db.close()
    if args.create_admin:
        return
    with ThreadingHTTPServer(("127.0.0.1", args.port), CabinetHandler) as server:
        server.db_path = args.db
        server.origin = origin
        server.host_header = parts.netloc
        server.secure = parts.scheme == "https"
        server.cookie = "__Host-kabinet-session" if server.secure else "kabinet-local-session"
        print(f"Кабинет слушает 127.0.0.1:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
