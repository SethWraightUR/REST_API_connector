# Changelog

## 1.0.0

First release. Licensed under the Apache License, Version 2.0.

- Application node to store UR, MiR, and custom servers with Basic, Bearer, or API key authentication.
- Preset command catalogs for the PolyScope X Robot API and the MiR REST API 2.0.0. Presets start turned off.
- Custom commands on any server, with an optional body taken from a string variable.
- Program node that sends a request and stores the JSON result in a string variable.
- Path and body fields that accept typed text or string variables.
- Sidebar panel to send a request and view the sent message and the response.
- Python XML-RPC backend container that keeps credentials out of URScript.
