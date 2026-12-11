# Contracts

Generated contract files that the backend and frontend share. Don't edit them by
hand. [ADR 0001](../docs/adr/0001-committed-generated-contracts.md) explains why
they are committed.

- `openapi.json`: exported HTTP API schema
- `jsonschema/`: JSON Schema files for client and server WebSocket messages

The backend exports these from its route, schema, and room protocol code. The
frontend generates TypeScript and Zod types from them.

Server messages may gain fields without breaking a page that was open before a
deploy: the server-event schemas leave objects open, so the frontend drops a
field it does not know. Removing or renaming a field, adding a value to an
enum, or changing what a field means still breaks such pages until they reload. Client messages work the same
way in the other direction: the backend drops fields it does not know.

For such a breaking change, bump `PROTOCOL_VERSION` in `backend/app/rooms/protocol.py`. The
server sends it in `room_state`, and a page built with an older one offers a reload.
`just check-contracts` fails when the server-event schema breaks against `origin/main` without
a bump. It checks removed fields, types, consts, enums, required fields, bounds and
patterns; it cannot see a field that keeps its shape but changes meaning, so bump by hand for that.

From the repository root:

```bash
just generate-contracts    # or: pnpm run contracts:generate
just check-contracts       # or: pnpm run contracts:check
```
