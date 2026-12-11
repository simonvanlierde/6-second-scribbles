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
`just check-contracts` fails when either event schema breaks against `origin/main` without a
bump. For server events it flags what an open page would reject: a removed field or event type,
a field that is no longer required, an added enum value or union branch, or a loosened bound or
pattern. For client events it
flags what the new server would reject from an open page: a newly required
field, a removed event type or union branch, a removed enum value, or a tightened bound or
pattern. `format`, `multipleOf` and `uniqueItems` count like a pattern, and a changed type or
const counts in both. A new optional field, a new event type, a removed client field and a client
field that only widens (`integer` to `number`, or `X` to `X | None`) pass. So does a server
field that only narrows (`X | None` to `X`, or `str | int` to `int`): an open page still accepts
what is left. It cannot see a
field that keeps its shape but changes meaning, or a Pydantic validator the schema does not show,
so bump by hand for those.

From the repository root:

```bash
just generate-contracts    # or: pnpm run contracts:generate
just check-contracts       # or: pnpm run contracts:check
```
