"""XML-RPC proxy for the REST API Connector.

URScript has no HTTP client, so program nodes and the sidebar call this service.
The service speaks XML-RPC only, on port 40405.

Methods
-------
connections_fingerprint() -> str
    Hash of the connections currently in memory, or "" when nothing has been
    registered. That empty string is the state after a container restart.
    The value is a hash, never the credentials.

register_connections(json_text) -> str
    Replace the in-memory list with the JSON array and return its fingerprint.
    The hash uses the same canonical JSON as the frontend, so the two sides can
    compare without exchanging the previous credentials.

request(connection_id, command_id, method, path, body, detail="") -> str
    Perform one HTTP call and return a JSON string ``{"status", "body", "error"}``.
    A command id uses that enabled command. A non-empty body replaces the saved
    body. An empty command id sends the method, path, and body passed in.
    Unknown connections, unknown commands, and disabled commands return an error
    result and do not call the target server.
    Program nodes omit ``detail``. The sidebar passes ``"1"``, and then the
    result also includes ``sent``: the method, URL, content type, and body that
    were sent, without credential headers. That sidebar result is not shortened
    to a URScript string.

Credentials stay in this process only. They are never written to logs.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import logging
import re
import sys
import threading
import urllib.parse
from dataclasses import dataclass
from socketserver import ThreadingMixIn
from typing import Mapping
from xmlrpc.server import SimpleXMLRPCRequestHandler, SimpleXMLRPCServer

XMLRPC_PORT = 40405
REQUEST_TIMEOUT_SECONDS = 10.0
# URScript strings are byte arrays and cannot exceed 1023 (script manual, str_cat).
MAX_URSCRIPT_STRING_BYTES = 1023
MAX_RESPONSE_READ_BYTES = 8192
ALLOWED_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE"})
# Sixth argument from the sidebar. Program nodes leave it off.
REQUEST_DETAIL = "1"
_HEADER_NAME = re.compile(r"^[!#$%&'*+\-.0-9A-Z^_`a-z|~]+$")

logger = logging.getLogger("rest_api_connector")


def canonical_json(value: object) -> str:
    """Canonical JSON shared with the frontend fingerprint helper.

    Object keys are sorted by UTF-16 code unit. Arrays keep their order.
    Strings and numbers follow ``JSON.stringify`` via ``json.dumps`` with
    ``ensure_ascii=False`` (U+2028 and U+2029 stay as characters, matching
    current ``JSON.stringify``). There is no whitespace.
    """
    return _encode(value)


def fingerprint_connections(connections: object) -> str:
    """Lowercase SHA-256 hex of the canonical JSON, including credentials."""
    payload = canonical_json(connections).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def join_url(scheme: str, host: str, port: int, base_path: str, path: str) -> str:
    """Build ``scheme://host:port`` plus ``base_path`` and ``path`` with one slash between them."""
    if scheme not in ("http", "https"):
        raise ValueError("Unsupported scheme")
    normalized_port = _normalize_port(port)
    trimmed_host = host.strip()
    if trimmed_host == "":
        raise ValueError("Missing host")
    route = _join_paths(base_path, path)
    return f"{scheme}://{_format_host(trimmed_host)}:{normalized_port}{route}"


def auth_headers(auth: object) -> dict[str, str]:
    """Headers for ``none``, ``basic``, ``bearer``, or ``apiKey`` auth.

    Basic credentials are UTF-8 before base64. Nothing is placed in the URL.
    """
    if not isinstance(auth, dict):
        raise ValueError("Missing auth")
    kind = auth.get("type")
    if kind == "none":
        return {}
    if kind == "basic":
        username = auth.get("username")
        password = auth.get("password")
        if not isinstance(username, str) or not isinstance(password, str):
            raise ValueError("Basic auth needs a username and password")
        token = base64.b64encode(f"{username}:{password}".encode("utf-8")).decode("ascii")
        return {"Authorization": f"Basic {token}"}
    if kind == "bearer":
        token = auth.get("token")
        if not isinstance(token, str):
            raise ValueError("Bearer auth needs a token")
        _reject_header_value(token)
        return {"Authorization": f"Bearer {token}"}
    if kind == "apiKey":
        header = auth.get("header")
        value = auth.get("value")
        if not isinstance(header, str) or not isinstance(value, str):
            raise ValueError("API key auth needs a header and value")
        header_name = header.strip()
        if _HEADER_NAME.fullmatch(header_name) is None:
            raise ValueError("Invalid API key header")
        _reject_header_value(value)
        return {header_name: value}
    raise ValueError("Unsupported auth type")


def describe_sent_message(prepared: PreparedRequest) -> str:
    """Method, URL, content type, and body of the request that was sent.

    Authorization and API-key headers are left out. A body is sent as JSON,
    so the content type is included only in that case.
    """
    lines = [f"{prepared.method} {prepared.url}"]
    if prepared.body != "":
        lines.append("Content-Type: application/json")
        lines.append("")
        lines.append(prepared.body)
    return "\n".join(lines)


def encode_detail_result(status: int, body: str, error: str, sent: str) -> str:
    """Sidebar result: status, the body that was read, the error, and ``sent``.

    The body is not shortened to a URScript string. ``sent`` has no credentials.
    """
    return json.dumps(
        {"status": status, "body": body, "error": error, "sent": sent},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def encode_result(status: int, body: str, error: str) -> str:
    """JSON object as one string that fits in a URScript string."""

    def pack(body_text: str, error_text: str) -> str:
        return json.dumps(
            {"status": status, "body": body_text, "error": error_text},
            ensure_ascii=False,
            separators=(",", ":"),
        )

    encoded = pack(body, error)
    if _utf8_len(encoded) <= MAX_URSCRIPT_STRING_BYTES:
        return encoded

    fitted = _longest_prefix(body, lambda prefix: pack(prefix, error))
    if fitted is not None:
        return fitted
    fitted = _longest_prefix(error, lambda prefix: pack("", prefix))
    if fitted is not None:
        return fitted
    return pack("", "")


def perform_http(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: str,
    timeout: float,
) -> tuple[int, str, str]:
    """Send one HTTP request.

    Returns ``(status, body, error)``. A completed HTTP response, including 4xx
    and 5xx, has an empty error. Redirects are not followed, so the Authorization
    header is not sent to another host. The body read is capped before the
    URScript-sized result is built.
    """
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https"):
        return 0, "", "Unsupported scheme"
    hostname = parsed.hostname
    if not hostname:
        return 0, "", "Missing host"
    port = parsed.port if parsed.port is not None else (443 if parsed.scheme == "https" else 80)
    target = parsed.path or "/"
    if parsed.query:
        target = f"{target}?{parsed.query}"
    payload = body.encode("utf-8") if body != "" else None
    connection_cls = http.client.HTTPSConnection if parsed.scheme == "https" else http.client.HTTPConnection
    try:
        connection = connection_cls(hostname, port, timeout=timeout)
        try:
            connection.request(method, target, body=payload, headers=dict(headers))
            response = connection.getresponse()
            raw = response.read(MAX_RESPONSE_READ_BYTES)
            text = raw.decode("utf-8", errors="replace")
            return response.status, text, ""
        finally:
            connection.close()
    except TimeoutError:
        return 0, "", "Request timed out"
    except OSError as exc:
        detail = exc.strerror or "network error"
        return 0, "", f"Request failed: {detail}"
    except (UnicodeError, http.client.HTTPException):
        return 0, "", "Request failed"
    except Exception:
        logger.warning("upstream request failed")
        return 0, "", "Request failed"


@dataclass(frozen=True)
class StoredCommand:
    method: object
    path: object
    body: object


@dataclass(frozen=True)
class StoredConnection:
    scheme: object
    host: object
    port: object
    base_path: object
    auth: object
    commands: Mapping[str, StoredCommand]
    disabled_ids: frozenset[str]


@dataclass(frozen=True)
class PreparedRequest:
    method: str
    url: str
    headers: Mapping[str, str]
    body: str


class ConnectionRegistry:
    """In-memory connections. A process restart clears them."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._connections: dict[str, StoredConnection] = {}
        self._fingerprint = ""

    def connections_fingerprint(self) -> str:
        with self._lock:
            return self._fingerprint

    def register_connections(self, payload: str) -> str:
        """Replace the saved list. Invalid JSON leaves the previous list in place."""
        if not isinstance(payload, str):
            raise TypeError("register_connections expects a JSON string")
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            raise ValueError("Invalid connections JSON") from None
        if not isinstance(parsed, list):
            raise ValueError("Connections JSON must be an array")
        indexed = _index_connections(parsed)
        digest = fingerprint_connections(parsed)
        with self._lock:
            self._connections = indexed
            self._fingerprint = digest
        return digest

    def request(
        self,
        connection_id: str,
        command_id: str,
        method: str,
        path: str,
        body: str,
        detail: str = "",
    ) -> str:
        """Return ``{"status", "body", "error"}`` without putting credentials in the result.

        ``detail`` of ``"1"`` also returns ``sent`` and keeps the full body that was read.
        """
        try:
            connection_id = _string_arg(connection_id)
            command_id = _string_arg(command_id)
            method = _string_arg(method)
            path = _string_arg(path)
            body = _string_arg(body)
            detail = _string_arg(detail)
            prepared = self._prepare(connection_id, command_id, method, path, body)
        except (TypeError, ValueError) as exc:
            return encode_result(0, "", str(exc))
        if isinstance(prepared, str):
            return encode_result(0, "", prepared)
        status, response_body, error = perform_http(
            prepared.method,
            prepared.url,
            prepared.headers,
            prepared.body,
            REQUEST_TIMEOUT_SECONDS,
        )
        if detail == REQUEST_DETAIL:
            return encode_detail_result(status, response_body, error, describe_sent_message(prepared))
        return encode_result(status, response_body, error)

    def _prepare(self, connection_id: str, command_id: str, method: str, path: str, body: str) -> PreparedRequest | str:
        with self._lock:
            stored = self._connections.get(connection_id)
            if stored is None:
                return "Unknown connection"
            if command_id != "":
                if command_id in stored.disabled_ids:
                    return "Command is disabled"
                command = stored.commands.get(command_id)
                if command is None:
                    return "Unknown command"
                resolved_method, resolved_path, resolved_body = _saved_command_request(command, path, body)
            else:
                resolved_method = method.strip().upper()
                resolved_path = path.strip()
                resolved_body = body
                if resolved_method == "" or resolved_path == "":
                    return "Custom request needs a method and a path"
            if resolved_method not in ALLOWED_METHODS:
                return "Unsupported method"
            if not isinstance(stored.scheme, str) or stored.scheme.strip().lower() not in ("http", "https"):
                return "Unsupported scheme"
            if not isinstance(stored.host, str):
                return "Missing host"
            base_path = stored.base_path if stored.base_path is not None else ""
            if not isinstance(base_path, str):
                return "Invalid base path"
            try:
                url = join_url(
                    stored.scheme.strip().lower(),
                    stored.host,
                    _coerce_port(stored.port),
                    base_path,
                    resolved_path,
                )
                headers: dict[str, str] = {}
                if resolved_body != "":
                    headers["Content-Type"] = "application/json"
                headers.update(auth_headers(stored.auth))
            except ValueError as exc:
                return str(exc)
            return PreparedRequest(resolved_method, url, headers, resolved_body)


class RequestHandler(SimpleXMLRPCRequestHandler):
    """Accept XML-RPC at ``/`` and do not log request bodies."""

    rpc_paths = ("/",)
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):  # noqa: A002
        return


class ThreadedXMLRPCServer(ThreadingMixIn, SimpleXMLRPCServer):
    daemon_threads = True
    allow_reuse_address = True


def build_server(
    address: tuple[str, int] = ("0.0.0.0", XMLRPC_PORT),
    registry: ConnectionRegistry | None = None,
) -> ThreadedXMLRPCServer:
    """XML-RPC server exposing only the three connector methods."""
    registry = registry if registry is not None else ConnectionRegistry()
    server = ThreadedXMLRPCServer(address, requestHandler=RequestHandler, allow_none=False)
    server.register_function(registry.connections_fingerprint, "connections_fingerprint")
    server.register_function(registry.register_connections, "register_connections")
    server.register_function(registry.request, "request")
    return server


def serve(port: int = XMLRPC_PORT) -> None:
    server = build_server(("0.0.0.0", port))
    logger.info("REST API connector XML-RPC server listening on port %s", port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Shutting down XML-RPC server")
    finally:
        server.server_close()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        stream=sys.stdout,
    )
    serve()


def _encode(value: object) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not _is_finite(value):
            raise ValueError("Cannot fingerprint a non-finite number")
        if value.is_integer() and abs(value) <= 2**53:
            return str(int(value))
        return json.dumps(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ",".join(_encode(item) for item in value) + "]"
    if isinstance(value, dict):
        keys = sorted((key for key in value.keys()), key=_utf16_key)
        parts = [json.dumps(key, ensure_ascii=False) + ":" + _encode(value[key]) for key in keys]
        return "{" + ",".join(parts) + "}"
    raise TypeError(f"Cannot fingerprint a {type(value).__name__}")


def _utf16_key(text: object) -> bytes:
    if not isinstance(text, str):
        raise TypeError("Cannot fingerprint a non-string object key")
    return text.encode("utf-16-be", "surrogatepass")


def _is_finite(value: float) -> bool:
    return value == value and value not in (float("inf"), float("-inf"))


def _join_paths(base_path: str, path: str) -> str:
    base = base_path.strip()
    relative = path.strip()
    path_only = relative.split("?", 1)[0]
    if path_only.startswith("//") or "://" in path_only:
        raise ValueError("Path must stay on the connection host")
    if base == "":
        combined = relative
    elif relative == "":
        combined = base
    elif base.endswith("/") and relative.startswith("/"):
        combined = base + relative[1:]
    elif not base.endswith("/") and not relative.startswith("/"):
        combined = base + "/" + relative
    else:
        combined = base + relative
    if not combined.startswith("/"):
        combined = "/" + combined
    return combined


def _format_host(host: str) -> str:
    if ":" in host and not (host.startswith("[") and host.endswith("]")):
        return f"[{host}]"
    return host


def _normalize_port(port: object) -> int:
    if isinstance(port, bool) or not isinstance(port, int):
        raise ValueError("Invalid port")
    if port < 1 or port > 65535:
        raise ValueError("Invalid port")
    return port


def _coerce_port(port: object) -> int:
    if isinstance(port, float) and port.is_integer():
        port = int(port)
    return _normalize_port(port)


def _reject_header_value(value: str) -> None:
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise ValueError("Invalid header value")
    try:
        value.encode("latin-1")
    except UnicodeEncodeError:
        raise ValueError("Invalid header value") from None


def _index_connections(connections: list) -> dict[str, StoredConnection]:
    """Index connections. Disabled commands are recorded but not callable."""
    indexed: dict[str, StoredConnection] = {}
    for entry in connections:
        stored = _store_connection(entry)
        if stored is None:
            continue
        connection_id, connection = stored
        indexed[connection_id] = connection
    return indexed


def _store_connection(entry: object) -> tuple[str, StoredConnection] | None:
    if not isinstance(entry, dict):
        return None
    connection_id = entry.get("id")
    if not isinstance(connection_id, str) or connection_id == "":
        return None
    commands: dict[str, StoredCommand] = {}
    disabled: set[str] = set()
    raw_commands = entry.get("commands")
    if isinstance(raw_commands, list):
        for command in raw_commands:
            if not isinstance(command, dict):
                continue
            command_id = command.get("id")
            if not isinstance(command_id, str) or command_id == "":
                continue
            if command.get("enabled") is True:
                commands[command_id] = StoredCommand(
                    method=command.get("method"),
                    path=command.get("path"),
                    body=command.get("body", ""),
                )
                disabled.discard(command_id)
            else:
                commands.pop(command_id, None)
                disabled.add(command_id)
    connection = StoredConnection(
        scheme=entry.get("scheme"),
        host=entry.get("host"),
        port=entry.get("port"),
        base_path=entry.get("basePath", ""),
        auth=entry.get("auth"),
        commands=commands,
        disabled_ids=frozenset(disabled),
    )
    return connection_id, connection


def _saved_command_request(command: StoredCommand, path: str, body: str) -> tuple[str, str, str]:
    if not isinstance(command.method, str) or not isinstance(command.path, str):
        raise ValueError("Command is missing a method or a path")
    method = command.method.strip().upper()
    saved_path = command.path.strip()
    # A non-empty path argument replaces the saved path (Is licensed fills in its placeholders).
    override = path.strip() if isinstance(path, str) else ""
    resolved_path = override if override else saved_path
    if method == "" or resolved_path == "":
        raise ValueError("Command is missing a method or a path")
    if not isinstance(command.body, str):
        raise ValueError("Invalid command body")
    # A non-empty body argument replaces the saved body (load program, enqueue mission).
    outgoing = body if body != "" else command.body
    return method, resolved_path, outgoing


def _string_arg(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    raise TypeError("Expected a string")


def _utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def _longest_prefix(text: str, pack) -> str | None:
    best: str | None = None
    low = 0
    high = len(text)
    while low <= high:
        mid = (low + high) // 2
        candidate = pack(text[:mid])
        if _utf8_len(candidate) <= MAX_URSCRIPT_STRING_BYTES:
            best = candidate
            low = mid + 1
        else:
            high = mid - 1
    return best


if __name__ == "__main__":
    main()
