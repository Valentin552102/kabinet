import http.client
import json
from pathlib import Path
import re
import struct
import tempfile
import threading
import unittest
from urllib.parse import urlencode

import server


class AccountFlow(unittest.TestCase):
    def test_application_icons(self):
        manifest = json.loads((server.ROOT / "kabinet.webmanifest").read_text(encoding="utf-8"))
        self.assertEqual(manifest["short_name"], "Кабинет")
        for icon in manifest["icons"]:
            self.assertIn(icon["src"], server.ASSETS)
            content = (server.ROOT / icon["src"]).read_bytes()
            self.assertEqual(content[:8], b"\x89PNG\r\n\x1a\n")
            width, height = struct.unpack(">II", content[16:24])
            self.assertEqual(icon["sizes"], f"{width}x{height}")

    def test_activation_isolation_conflicts_and_revocation(self):
        with tempfile.TemporaryDirectory() as directory:
            db_path = Path(directory) / "test.sqlite3"
            db = server.connect(db_path)
            with db:
                db.executescript(server.SCHEMA)
                server.create_account(db, "admin", "Администратор", "test-admin-password", admin=True)
            db.close()
            with server.ThreadingHTTPServer(("127.0.0.1", 0), server.CabinetHandler) as http:
                port = http.server_port
                http.db_path = db_path
                http.host_header = f"127.0.0.1:{port}"
                http.origin = f"http://{http.host_header}"
                http.secure = False
                http.cookie = "kabinet-local-session"
                worker = threading.Thread(target=http.serve_forever, daemon=True)
                worker.start()
                try:
                    self.exercise(port, http.origin)
                finally:
                    http.shutdown()
                    worker.join()

    def exercise(self, port, origin):
        def call(method, path, payload=None, cookie="", token=None, source=origin):
            headers = {"Cookie": cookie, "Origin": source}
            if token:
                headers["X-CSRF-Token"] = token
            if isinstance(payload, dict):
                headers["Content-Type"] = "application/json"
                payload = json.dumps(payload)
            elif isinstance(payload, str):
                headers["Content-Type"] = "application/x-www-form-urlencoded"
            client = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                client.request(method, path, body=payload, headers=headers)
                response = client.getresponse()
                return response.status, response.getheader("Set-Cookie"), response.read().decode()
            finally:
                client.close()

        def login(user):
            code, cookie, _ = call("POST", "/login", urlencode({"login": user, "password": f"test-{user}-password"}))
            self.assertEqual(code, 303)
            self.assertIn("HttpOnly; SameSite=Strict", cookie)
            return cookie.split(";", 1)[0]

        def context(cookie):
            code, _, html = call("GET", "/", cookie=cookie)
            self.assertEqual(code, 200)
            return json.loads(re.search(r'id="accountContext" type="application/json">(.*?)</script>', html)[1])

        self.assertEqual(call("GET", "/")[0], 303)
        self.assertEqual(call("GET", "/config.local.js")[0], 404)
        self.assertEqual(call("GET", "/kabinet.webmanifest")[0], 200)
        admin = login("admin")
        admin_csrf = context(admin)["csrf"]
        for user in ("first", "second"):
            payload = {"name": user, "login": user, "password": f"test-{user}-password", "days": 7}
            self.assertEqual(call("POST", "/api/access", payload, admin)[0], 403)
            self.assertEqual(call("POST", "/api/access", payload, admin, admin_csrf)[0], 200)
        first, second = login("first"), login("second")
        account = context(first)
        self.assertEqual(call("GET", "/api/access", cookie=first)[0], 403)
        sample = {"revision": 0, "data": {"jarvis-agreements-v1": json.dumps({"items": [{"id": "secret",
                  "text": "</script><script>window.wrong=true</script>"}]})}}
        self.assertEqual(call("PUT", "/api/data", sample, first, account["csrf"], source="https://example.org")[0], 403)
        self.assertEqual(call("PUT", "/api/data", sample, first, account["csrf"])[0], 200)
        self.assertEqual(context(first)["revision"], 1)
        self.assertEqual(context(first)["data"], sample["data"])
        self.assertEqual(context(second)["data"], {})
        self.assertEqual(call("PUT", "/api/data", sample, first, account["csrf"])[0], 409)
        self.assertEqual(call("POST", "/api/access/change", {"id": account["account"]["id"], "days": 0},
                              admin, admin_csrf)[0], 200)
        self.assertEqual(call("PUT", "/api/data", sample, first, account["csrf"])[0], 401)
        self.assertEqual(call("POST", "/login", urlencode({"login": "first", "password": "test-first-password"}))[0], 401)
        self.assertEqual(call("POST", "/api/access/change", {"id": account["account"]["id"], "days": 30},
                              admin, admin_csrf)[0], 200)
        first = login("first")
        other_tab = login("first")
        current = context(first)
        self.assertEqual(current["data"], sample["data"])
        self.assertEqual(call("POST", "/api/password", {"old": "test-first-password", "new": "test-replacement-password"},
                              first, current["csrf"])[0], 200)
        self.assertEqual(call("GET", "/", cookie=other_tab)[0], 303)
        self.assertEqual(context(first)["data"], sample["data"])


if __name__ == "__main__":
    unittest.main()
