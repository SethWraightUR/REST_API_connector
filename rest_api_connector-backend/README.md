# REST API Connector backend

Python XML-RPC service that performs the HTTP requests for the REST API Connector URCap. It uses only the standard library and listens on port 40405.

| Method | Purpose |
| --- | --- |
| `connections_fingerprint()` | Hash of the connections held in memory, or `""` after a restart. |
| `register_connections(json_text)` | Replace the in-memory connection list and return its fingerprint. |
| `request(connection_id, command_id, method, path, body, detail="")` | Perform one HTTP call and return `{"status","body","error"}` as a JSON string. |

See the docstring at the top of `src/proxy.py` for details.

## Test

```shell
npm test
```

## Build the image

```shell
npm run build
```

This builds `rest_api_connector-backend:latest` (set `ARCH=linux/arm64` for ARM) and saves it to `dist/rest_api_connector-backend.tar`.
