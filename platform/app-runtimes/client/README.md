# @domicile-desktop/app-host-client

How an app module talks to `domicile-app-host`, the process it spawns for
what its sandbox cannot reach (the browser's history, the config files). The
protocol is `domicile_app_host`'s.

| Export | What it is |
|---|---|
| `.` | `spawnedAppHost({ processes, onEvent })`: starts the host on the first request and again after it ends, and gives `ask(request, wanted)`, which resolves with the reply of type `wanted` or rejects with why not, a `refused` reply among them. Also the `AppRequest`, `AppReply` and `AppEvent` types. |
| `./wire-schemas` | The zod schemas of what the host answers and tells an app, generated from `platform/app-runtimes/host/wire/app-host.schema.json`. A parse drops keys it does not know. |
| `./wire-types` | The types of what an app asks, from the same schema. |
| `./frames` | `encodeFrame` and `frameDecoder`: each message is a 4-byte little-endian length, then that many bytes of UTF-8 JSON. |
| `./fake` | Fake host processes for an app's client tests: `started(spawnedHost, ask)` gives the processes it spawned, what the app wrote to each, and `answer` and `end` to drive them. |

Used by `app-history` and `app-settings`.
