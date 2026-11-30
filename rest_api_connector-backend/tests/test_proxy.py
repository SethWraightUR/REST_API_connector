"""Proxy tests: URL joining, auth headers, fingerprint, and request dispatch."""

from __future__ import annotations

import base64
import json
import socket
import sys
import threading
import unittest
import xmlrpc.client
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from proxy import (  # noqa: E402
    MAX_URSCRIPT_STRING_BYTES,
    XMLRPC_PORT,
    ConnectionRegistry,
    auth_headers,
    build_server,
    canonical_json,
    encode_result,
    fingerprint_connections,
    join_url,
    perform_http,
)

# Same connection the frontend fingerprint spec hashes, including the non-ASCII token.
SAVED = {
    "id": "conn-1",
    "name": "UR",
    "kind": "ur",
    "scheme": "http",
    "host": "10.0.0.8",
    "port": 80,
    "basePath": "/universal-robots/robot-api",
    "auth": {"type": "bearer", "token": "tökën"},
    "commands": [
        {
            "id": "cmd-1",
            "name": "Load program",
            "method": "PUT",
            "path": "/program/v1/loaded",
            "body": '{"name":""}',
            "enabled": False,
            "presetKey": "loadProgram",
        }
    ],
}
CANONICAL = (
    '[{"auth":{"token":"tökën","type":"bearer"},"basePath":"/universal-robots/robot-api",'
    '"commands":[{"body":"{\\"name\\":\\"\\"}","enabled":false,"id":"cmd-1","method":"PUT",'
    '"name":"Load program","path":"/program/v1/loaded","presetKey":"loadProgram"}],'
    '"host":"10.0.0.8","id":"conn-1","kind":"ur","name":"UR","port":80,"scheme":"http"}]'
)
SAVED_HASH = "610122c8c5c2d086771176e51fe67c320f4709396d3598f6734e41121c869c62"
EMPTY_LIST_HASH = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"


class RecordingHandler(BaseHTTPRequestHandler):
    def _record(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length else b""
        self.server.events.append(
            {
                "method": self.command,
                "path": self.path,
                "headers": {key.lower(): value for key, value in self.headers.items()},
                "body": raw.decode("utf-8"),
            }
        )
        payload = self.server.response_body
        self.send_response(self.server.response_status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = _record

    def log_message(self, format, *args):  # noqa: A002
        return


class CanonicalJsonTests(unittest.TestCase):
    def test_matches_frontend_canonical_form_and_hash(self):
        self.assertEqual(canonical_json([SAVED]), CANONICAL)
        self.assertEqual(fingerprint_connections([SAVED]), SAVED_HASH)
        self.assertNotIn("tökën", SAVED_HASH)
        self.assertEqual(canonical_json([]), "[]")
        self.assertEqual(fingerprint_connections([]), EMPTY_LIST_HASH)

    def test_sorts_object_keys_by_utf16_code_unit(self):
        emoji = "\U0001F600"
        bmp = "\uE000"
        encoded = canonical_json({bmp: 1, emoji: 2})
        self.assertEqual(
            encoded,
            "{" + json.dumps(emoji, ensure_ascii=False) + ":2," + json.dumps(bmp, ensure_ascii=False) + ":1}",
        )
        self.assertEqual(canonical_json({"b": 1, "a": "x"}), '{"a":"x","b":1}')
        self.assertEqual(canonical_json([2, 1, None]), "[2,1,null]")
        self.assertEqual(canonical_json("\u2028"), '"\u2028"')


class FingerprintRegistryTests(unittest.TestCase):
    def test_fingerprint_is_empty_before_register(self):
        registry = ConnectionRegistry()

        self.assertEqual(registry.connections_fingerprint(), "")
        self.assertNotEqual(registry.connections_fingerprint(), EMPTY_LIST_HASH)

        digest = registry.register_connections("[]")

        self.assertEqual(digest, EMPTY_LIST_HASH)
        self.assertEqual(registry.connections_fingerprint(), EMPTY_LIST_HASH)

    def test_same_list_has_the_same_fingerprint(self):
        registry = ConnectionRegistry()
        reordered = """[{
            "port": 80,
            "host": "10.0.0.8",
            "commands": [{
                "presetKey": "loadProgram",
                "enabled": false,
                "body": "{\\"name\\":\\"\\"}",
                "path": "/program/v1/loaded",
                "method": "PUT",
                "name": "Load program",
                "id": "cmd-1"
            }],
            "auth": {"token": "tökën", "type": "bearer"},
            "basePath": "/universal-robots/robot-api",
            "scheme": "http",
            "kind": "ur",
            "name": "UR",
            "id": "conn-1"
        }]"""

        first = registry.register_connections(json.dumps([SAVED]))
        second = registry.register_connections(reordered)

        self.assertEqual(first, SAVED_HASH)
        self.assertEqual(second, first)
        self.assertNotIn("tökën", first)

    def test_credential_or_command_edit_changes_the_fingerprint(self):
        original = fingerprint_connections([SAVED])

        new_token = json.loads(json.dumps([SAVED]))
        new_token[0]["auth"]["token"] = "other-token"
        self.assertNotEqual(fingerprint_connections(new_token), original)

        edited_body = json.loads(json.dumps([SAVED]))
        edited_body[0]["commands"][0]["body"] = '{"name":"demo"}'
        self.assertNotEqual(fingerprint_connections(edited_body), original)

        enabled = json.loads(json.dumps([SAVED]))
        enabled[0]["commands"][0]["enabled"] = True
        self.assertNotEqual(fingerprint_connections(enabled), original)

    def test_invalid_json_keeps_the_previous_list(self):
        registry = ConnectionRegistry()
        registry.register_connections(json.dumps([SAVED]))

        with self.assertRaises(ValueError):
            registry.register_connections("{")
        with self.assertRaises(ValueError):
            registry.register_connections('{"id":"conn-1"}')

        self.assertEqual(registry.connections_fingerprint(), SAVED_HASH)
        parsed = json.loads(registry.request("missing", "cmd-1", "", "", ""))
        self.assertEqual(parsed["error"], "Unknown connection")

    def test_register_replaces_the_previous_list(self):
        registry = ConnectionRegistry()
        registry.register_connections(json.dumps([SAVED]))

        digest = registry.register_connections("[]")

        self.assertEqual(digest, EMPTY_LIST_HASH)
        parsed = json.loads(registry.request("conn-1", "cmd-1", "", "", ""))
        self.assertEqual(parsed["error"], "Unknown connection")


class UrlAndAuthTests(unittest.TestCase):
    def test_joins_base_path_and_command_path(self):
        self.assertEqual(
            join_url("http", "10.0.0.8", 80, "/universal-robots/robot-api", "/robotstate/v1/state"),
            "http://10.0.0.8:80/universal-robots/robot-api/robotstate/v1/state",
        )
        self.assertEqual(
            join_url("http", "mir.local", 80, "/api/v2.0.0", "/status"),
            "http://mir.local:80/api/v2.0.0/status",
        )
        self.assertEqual(
            join_url("http", "10.0.0.9", 80, "/api/v2.0.0/", "/status"),
            "http://10.0.0.9:80/api/v2.0.0/status",
        )
        self.assertEqual(
            join_url("http", "10.0.0.9", 80, "/api/v2.0.0", "status"),
            "http://10.0.0.9:80/api/v2.0.0/status",
        )
        self.assertEqual(join_url("http", "10.0.0.9", 8080, "", "/ping"), "http://10.0.0.9:8080/ping")
        self.assertEqual(join_url("https", "example.com", 443, "v1", "items"), "https://example.com:443/v1/items")
        self.assertEqual(
            join_url("http", "10.0.0.9", 80, "/api/v2.0.0", "/missions?limit=1"),
            "http://10.0.0.9:80/api/v2.0.0/missions?limit=1",
        )
        self.assertEqual(join_url("http", "::1", 80, "", "/ping"), "http://[::1]:80/ping")

    def test_rejects_a_path_that_would_change_host(self):
        with self.assertRaises(ValueError):
            join_url("http", "10.0.0.8", 80, "/api", "//evil.example/secret")
        with self.assertRaises(ValueError):
            join_url("http", "10.0.0.8", 80, "/api", "http://evil.example/secret")
        with self.assertRaises(ValueError):
            join_url("ftp", "10.0.0.8", 80, "", "/")
        with self.assertRaises(ValueError):
            join_url("http", "  ", 80, "", "/")
        with self.assertRaises(ValueError):
            join_url("http", "10.0.0.8", 0, "", "/")

    def test_auth_headers_for_none_basic_bearer_and_api_key(self):
        self.assertEqual(auth_headers({"type": "none"}), {})

        basic = auth_headers({"type": "basic", "username": "user", "password": "påss"})
        encoded = basic["Authorization"].split(" ", 1)[1]
        self.assertEqual(base64.b64decode(encoded), "user:påss".encode("utf-8"))
        self.assertTrue(basic["Authorization"].startswith("Basic "))

        self.assertEqual(auth_headers({"type": "bearer", "token": "tökën"}), {"Authorization": "Bearer tökën"})
        self.assertEqual(
            auth_headers({"type": "apiKey", "header": "X-Api-Key", "value": "abc"}),
            {"X-Api-Key": "abc"},
        )
        with self.assertRaises(ValueError):
            auth_headers({"type": "unknown"})
        with self.assertRaises(ValueError):
            auth_headers(None)

    def test_result_fits_in_a_urscript_string(self):
        original = "ö" * 2000
        encoded = encode_result(200, original, "")

        self.assertLessEqual(len(encoded.encode("utf-8")), MAX_URSCRIPT_STRING_BYTES)
        parsed = json.loads(encoded)
        self.assertEqual(parsed["status"], 200)
        self.assertEqual(parsed["error"], "")
        self.assertTrue(original.startswith(parsed["body"]))
        self.assertLess(len(parsed["body"]), len(original))


class RequestTests(unittest.TestCase):
    def setUp(self):
        self.httpd = HTTPServer(("127.0.0.1", 0), RecordingHandler)
        self.httpd.events = []
        self.httpd.response_body = b'{"robotmode":"RUNNING"}'
        self.httpd.response_status = 200
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.httpd.server_address[1]
        self.registry = ConnectionRegistry()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)

    def test_saved_command_sends_catalog_request_and_auth(self):
        self._register(auth={"type": "bearer", "token": "secret-token"})

        result = self.registry.request("ur-1", "power-on", "", "", "")

        parsed = json.loads(result)
        self.assertEqual(parsed, {"status": 200, "body": '{"robotmode":"RUNNING"}', "error": ""})
        self.assertNotIn("secret-token", result)
        self.assertEqual(len(self.httpd.events), 1)
        event = self.httpd.events[0]
        self.assertEqual(event["method"], "PUT")
        self.assertEqual(event["path"], "/universal-robots/robot-api/robotstate/v1/state")
        self.assertEqual(event["headers"]["authorization"], "Bearer secret-token")
        self.assertEqual(event["headers"]["content-type"], "application/json")
        self.assertEqual(event["body"], '{"action":"POWER_ON"}')

    def test_saved_command_uses_a_filled_path_when_one_is_given(self):
        self._register()
        connection = {
            "id": "ur-1",
            "name": "UR",
            "kind": "ur",
            "scheme": "http",
            "host": "127.0.0.1",
            "port": self.port,
            "basePath": "/universal-robots/robot-api",
            "auth": {"type": "none"},
            "commands": [
                {
                    "id": "licensed",
                    "name": "Is licensed",
                    "method": "GET",
                    "path": "/license/v1/license/{vendor_id}/{product_code}",
                    "body": "",
                    "enabled": True,
                    "presetKey": "isLicensed",
                }
            ],
        }
        self.registry.register_connections(json.dumps([connection]))

        result = self.registry.request("ur-1", "licensed", "", "/license/v1/license/com.example/widget", "")

        parsed = json.loads(result)
        self.assertEqual(parsed["status"], 200)
        self.assertEqual(self.httpd.events[-1]["method"], "GET")
        self.assertEqual(
            self.httpd.events[-1]["path"],
            "/universal-robots/robot-api/license/v1/license/com.example/widget",
        )

    def test_detail_returns_the_sent_message_and_the_full_response(self):
        self.httpd.response_body = b"x" * 5000
        self._register()

        parsed = json.loads(self.registry.request("ur-1", "power-on", "", "", "", "1"))

        self.assertEqual(parsed["status"], 200)
        self.assertEqual(parsed["body"], "x" * 5000)
        self.assertEqual(parsed["error"], "")
        self.assertEqual(
            parsed["sent"],
            "\n".join(
                [
                    f"PUT http://127.0.0.1:{self.port}/universal-robots/robot-api/robotstate/v1/state",
                    "Content-Type: application/json",
                    "",
                    '{"action":"POWER_ON"}',
                ]
            ),
        )
        self.assertNotIn("secret-token", parsed["sent"])
        self.assertGreater(len(json.dumps(parsed).encode("utf-8")), MAX_URSCRIPT_STRING_BYTES)

        custom = json.loads(self.registry.request("ur-1", "", "get", "/system/v1/controlmode", "", "1"))
        self.assertEqual(
            custom["sent"],
            f"GET http://127.0.0.1:{self.port}/universal-robots/robot-api/system/v1/controlmode",
        )
        self.assertNotIn("secret-token", custom["sent"])

        refused = json.loads(self.registry.request("missing", "power-on", "", "", "", "1"))
        self.assertEqual(refused, {"status": 0, "body": "", "error": "Unknown connection"})
        self.assertNotIn("sent", refused)

    def test_detail_includes_the_sent_message_when_the_call_fails(self):
        probe = socket.socket()
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
        probe.close()
        self.port = port
        self._register(auth={"type": "apiKey", "header": "X-Api-Key", "value": "abc"})

        parsed = json.loads(self.registry.request("ur-1", "power-on", "", "", "", "1"))

        self.assertEqual(parsed["status"], 0)
        self.assertTrue(parsed["error"].startswith("Request failed"))
        self.assertIn(f"PUT http://127.0.0.1:{port}/universal-robots/robot-api/robotstate/v1/state", parsed["sent"])
        self.assertIn('{"action":"POWER_ON"}', parsed["sent"])
        self.assertNotIn("abc", parsed["sent"])

    def test_non_empty_body_replaces_saved_body_and_empty_body_keeps_it(self):
        self._register()

        replaced = self.registry.request("ur-1", "power-on", "", "", '{"action":"POWER_OFF"}')
        self.assertEqual(json.loads(replaced)["status"], 200)
        self.assertEqual(self.httpd.events[-1]["body"], '{"action":"POWER_OFF"}')

        self.registry.request("ur-1", "power-on", "", "", "")
        self.assertEqual(self.httpd.events[-1]["body"], '{"action":"POWER_ON"}')

    def test_disabled_unknown_and_custom_requests(self):
        self._register(enabled=False)
        disabled = json.loads(self.registry.request("ur-1", "power-on", "GET", "/ignored", "nope"))
        self.assertEqual(disabled["error"], "Command is disabled")
        self.assertEqual(disabled["status"], 0)
        self.assertEqual(self.httpd.events, [])

        self._register(enabled=True)
        unknown_connection = json.loads(self.registry.request("missing", "power-on", "", "", ""))
        unknown_command = json.loads(self.registry.request("ur-1", "missing", "", "", ""))
        self.assertEqual(unknown_connection["error"], "Unknown connection")
        self.assertEqual(unknown_command["error"], "Unknown command")
        self.assertEqual(self.httpd.events, [])

        custom = json.loads(self.registry.request("ur-1", "", "get", "/system/v1/controlmode", ""))
        self.assertEqual(custom["status"], 200)
        self.assertEqual(self.httpd.events[-1]["method"], "GET")
        self.assertEqual(self.httpd.events[-1]["path"], "/universal-robots/robot-api/system/v1/controlmode")
        self.assertNotIn("content-type", self.httpd.events[-1]["headers"])

        incomplete = json.loads(self.registry.request("ur-1", "", "", "", ""))
        self.assertEqual(incomplete["error"], "Custom request needs a method and a path")

    def test_basic_and_api_key_headers_reach_the_server(self):
        self._register(auth={"type": "basic", "username": "mir", "password": "secret"})
        self.registry.request("ur-1", "power-on", "", "", "")
        sent = self.httpd.events[-1]["headers"]["authorization"]
        self.assertEqual(base64.b64decode(sent.split(" ", 1)[1]), b"mir:secret")

        self._register(auth={"type": "apiKey", "header": "X-Api-Key", "value": "abc"})
        self.registry.request("ur-1", "", "POST", "/custom", '{"n":1}')
        event = self.httpd.events[-1]
        self.assertEqual(event["headers"]["x-api-key"], "abc")
        self.assertEqual(event["method"], "POST")
        self.assertEqual(event["path"], "/universal-robots/robot-api/custom")
        self.assertEqual(event["body"], '{"n":1}')
        self.assertNotIn("abc", event["path"])

    def test_upstream_status_and_capped_body(self):
        self.httpd.response_status = 503
        self.httpd.response_body = b'{"error":"busy"}'
        self._register()
        parsed = json.loads(self.registry.request("ur-1", "power-on", "", "", ""))
        self.assertEqual(parsed["status"], 503)
        self.assertEqual(parsed["body"], '{"error":"busy"}')
        self.assertEqual(parsed["error"], "")

        self.httpd.response_status = 200
        self.httpd.response_body = b"x" * 5000
        capped = self.registry.request("ur-1", "power-on", "", "", "")
        self.assertLessEqual(len(capped.encode("utf-8")), MAX_URSCRIPT_STRING_BYTES)
        self.assertTrue(json.loads(capped)["body"].startswith("x"))

    def _register(self, auth=None, enabled=True):
        connection = {
            "id": "ur-1",
            "name": "UR",
            "kind": "ur",
            "scheme": "http",
            "host": "127.0.0.1",
            "port": self.port,
            "basePath": "/universal-robots/robot-api",
            "auth": auth or {"type": "bearer", "token": "secret-token"},
            "commands": [
                {
                    "id": "power-on",
                    "name": "Power on",
                    "method": "PUT",
                    "path": "/robotstate/v1/state",
                    "body": '{"action":"POWER_ON"}',
                    "enabled": enabled,
                    "presetKey": "powerOn",
                }
            ],
        }
        self.registry.register_connections(json.dumps([connection]))


class ServerSurfaceTests(unittest.TestCase):
    def test_xmlrpc_server_exposes_the_three_methods_on_port_40405(self):
        self.assertEqual(XMLRPC_PORT, 40405)
        server = build_server(("127.0.0.1", 0))
        try:
            self.assertEqual(
                set(server.funcs),
                {"connections_fingerprint", "register_connections", "request"},
            )
        finally:
            server.server_close()

    def test_methods_round_trip_over_xmlrpc(self):
        registry = ConnectionRegistry()
        server = build_server(("127.0.0.1", 0), registry)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        transport = xmlrpc.client.Transport()
        client = xmlrpc.client.ServerProxy(f"http://127.0.0.1:{port}/", transport=transport, allow_none=False)
        try:
            self.assertEqual(client.connections_fingerprint(), "")
            digest = client.register_connections(json.dumps([SAVED]))
            self.assertEqual(digest, SAVED_HASH)
            self.assertEqual(client.connections_fingerprint(), SAVED_HASH)
            self.assertNotIn("tökën", digest)
            parsed = json.loads(client.request("missing", "", "GET", "/x", ""))
            self.assertEqual(parsed["error"], "Unknown connection")
            detailed = json.loads(client.request("missing", "", "GET", "/x", "", "1"))
            self.assertEqual(detailed["error"], "Unknown connection")
            self.assertNotIn("sent", detailed)
        finally:
            transport.close()
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_network_failure_returns_an_error_result(self):
        probe = socket.socket()
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
        probe.close()

        status, body, error = perform_http("GET", f"http://127.0.0.1:{port}/ping", {}, "", 2)

        self.assertEqual(status, 0)
        self.assertEqual(body, "")
        self.assertTrue(error.startswith("Request failed"))


if __name__ == "__main__":
    unittest.main()
