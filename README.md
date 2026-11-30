# REST API Connector (URCapX)

**Version 1.0.0**

A PolyScope X URCap that lets a Universal Robots program send HTTP requests to REST API servers and read the responses. URScript has no HTTP client, so the URCap ships a small Docker backend that makes the calls for the program.

Built-in setups:

- **UR**: the PolyScope X Robot API of another UR robot (`/universal-robots/robot-api`).
- **MiR**: the REST API 2.0.0 of a MiR robot (`/api/v2.0.0`).
- **Other**: any HTTP or HTTPS server. You define the scheme, host, port, base path, authentication, and commands.

## Contents

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Build and install](#build-and-install)
- [Using the URCap](#using-the-urcap)
- [Response format](#response-format)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Limitations](#limitations)
- [Security notes](#security-notes)
- [License](#license)

## How it works

The URCap has four parts:

| Part | Where it appears | What it does |
| --- | --- | --- |
| Application node | Application tab | Stores the servers, credentials, and which commands are enabled. |
| Program node | Program tree toolbox | Sends one request when the program runs and stores the response in a string variable. |
| Sidebar item | Sidebar | Sends a request on demand and shows what was sent and what came back. Useful for testing. |
| Backend container | Runs on the robot | An XML-RPC service (port 40405) that performs the HTTP calls. |

Credentials are registered with the backend over XML-RPC and are never written into the generated URScript. The backend holds them in memory only, so they are re-registered automatically when a program is built or after the container restarts.

## Requirements

To build:

- Node.js 20.19 or newer and npm (developed with Node 24 / npm 10)
- Docker (builds the backend image)
- The Universal Robots PolyScope X SDK workspace. This project expects to sit in the SDK folder, next to `manifest-spec-19.11.25.json`. The `validate-manifest` and `install-urcap` scripts read it from `../manifest-spec-19.11.25.json`.
- Python 3.11 or newer to run the backend tests

To run:

- A PolyScope X robot or the PolyScope X simulator (URSim)
- Network access from the robot to the servers you want to call

## Build and install

All commands are run from this folder.

```shell
# Install root, frontend, and backend dependencies
npm install

# Build the backend image, the frontend, and package everything
npm run build
```

The package is written to `target/rest_api_connector-1.0.0.urcapx`.

Install on the simulator (start it first):

```shell
npm run install-urcap -- --port <simulator_port>
```

Install on a real robot:

Install the .urcapx file from the robot's System Manager. Alternatively the file can be pushed over the network by running:

```shell
npm run install-urcap -- --host <robot_ip_address>
```

Remove it again:

```shell
npm run delete-urcap
```

## Using the URCap

### 1. Add a server (application node)

1. Open the **Application** tab and add the **REST API** node.
2. Choose **Add UR**, **Add MiR**, or **Add other**.
3. Give the server a **Name** (up to 16 characters, must be unique) and enter its **Host**.
4. Fill in the authentication:

| Type | Defaults | Credentials |
| --- | --- | --- |
| UR | `http`, port `80`, base path `/universal-robots/robot-api` | Bearer token |
| MiR | `http`, port `80`, base path `/api/v2.0.0` | Basic (username and password) |
| Other | `http`, port `80`, empty base path | None, Basic, Bearer token, or API key header |

   For UR and MiR the scheme, port, and base path are fixed to the values above. Only **Other** lets you change them.

5. Turn on the commands you want to use. UR and MiR servers come with a catalog of preset commands, **all turned off by default**. Only enabled commands appear in the program node and sidebar dropdowns.
6. For **Other** servers, use **Add command** to write your own commands: a name, an HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`), a path, and an optional JSON body. The body can come from a string variable.

Preset commands include:

- **UR**: power on/off, brake release, unlock protective stop, restart safety, play/pause/resume/stop, load program, read program/robot/safety/operational mode, remote-control state, is licensed, display/close popup, clear safety popup, list programs, add log entry, system time, versions, robot information, flight report, shutdown.
- **MiR**: get status, pause, set ready, get missions, get/clear mission queue, enqueue mission, get positions, get maps.

### 2. Test a request (sidebar)

1. Open the **REST API** item in the sidebar.
2. Pick a **Server** and a **Command** (or **Custom** for a one-off method, path, and body).
3. Fill in any fields the command asks for, then press **Send**.
4. The panel shows the **Sent** request (without credentials) and the **Response**.

### 3. Use a request in a program (program node)

1. Add a **REST request** node to the program tree.
2. Choose the **Variable** that receives the response. A new string variable named `response` is created for you. You can create or rename one in the dropdown.
3. Choose the **Server** and the **Command**.
4. Fill in the command's fields:
   - Placeholders in the path, such as `{vendor_id}` and `{product_code}` for **Is licensed**, appear as fields.
   - Commands with a body that needs input (**Load program**, **Display popup**, **Add log entry**, **Set system time**) show fields for each part. **Enqueue mission** asks for a mission id.
   - Each field accepts typed text or a string variable.
   - Choose **Custom** to enter a method, path, and body directly with **Configure**.
5. The node reports an error in the tree until the variable, server, and command are valid. A turned-off command is flagged.

The program waits for the response, then continues with the next node.

## Response format

The program variable is set to a JSON string:

```json
{"status":200,"body":"{\"program_state\":\"STOPPED\"}","error":""}
```

| Field | Meaning |
| --- | --- |
| `status` | HTTP status code. `0` when no response was received. |
| `body` | Response body as text. |
| `error` | Empty when the server answered, including 4xx and 5xx statuses. Otherwise a short reason such as `Request timed out`, `Unknown connection`, or `Command is disabled`. |

Check `status` and `error` in your program before using `body`.

## Testing

Backend (Python `unittest`):

```shell
npm test --prefix rest_api_connector-backend
```

Frontend (Karma and Jasmine, needs Chrome or Chromium):

```shell
cd rest_api_connector-frontend
npx ng test --watch=false
```

In a container or CI where Chrome cannot use its sandbox, run Karma with a launcher that passes `--no-sandbox`.

Lint:

```shell
npm run lint
```

## Project layout

```
rest_api_connector/
├── manifest.yaml                    URCap metadata, web archive and container definitions
├── package.json                     Build, package, and install scripts
├── rest_api_connector-frontend/     Angular app: application node, program node, sidebar
│   └── src/app/
│       ├── backend/                 XML-RPC client and connection registration
│       ├── models/                  Connection types, command catalogs, helpers
│       └── components/              Application node, program node, sidebar
└── rest_api_connector-backend/      Python XML-RPC proxy that makes the HTTP calls
    ├── Dockerfile
    ├── src/proxy.py
    └── tests/test_proxy.py
```

## Limitations

- HTTP calls time out after 10 seconds.
- Redirects are not followed.
- Only the first 8 KB of a response body is read. URScript strings are limited to 1023 bytes, so the JSON result handed to the program is shortened to fit. The sidebar shows the longer body.
- Request bodies are sent as `application/json`.
- File upload and download endpoints (for example UR program file transfer and support-file download) are not in the preset catalog.
- Server names are limited to 16 characters.

## Security notes

- Credentials are stored in the application node, which is saved with the robot's installation data and is not encrypted by this URCap. Use accounts with the least privilege needed.
- The defaults use `http`. Choose `https` on an **Other** server when the target supports it.
- The backend does not log request bodies or credentials, and the sidebar's **Sent** view leaves out credential headers.
- Commands that move or power the robot (Power on, Brake release, Play, Shutdown) take effect immediately when sent. Test them with care.

## License

This project is licensed under the [Apache License, Version 2.0](LICENSE) and is copyright Universal Robots A/S. You may use, modify, and redistribute it under that license. See the `LICENSE` file for the full terms and the `NOTICE` file for the copyright line.

The license covers the code in this repository. It does not change the terms of the Universal Robots PolyScope X SDK that this URCap is built with. Those are the *License Terms for SDKs*, and they still apply to the SDK files and to any use of the SDK.
