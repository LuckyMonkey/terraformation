# Terraformation 0.6: experimental local run

`terraformation run <assembly> [--config file] [--json]` runs mapped Node functions in child processes and exposes supported HTTP APIs, function URLs, and WebSocket APIs on loopback. Hooks run during startup. Handlers start on first invocation; `ready` means the asset was found and checked, not that the handler has loaded. A crashed or timed-out function is restarted on its next invocation. The request body limit is 6 MiB.

On Node v22.23.2, this command produced the following output; the operating system chooses the ports:

```text
$ node src/cli.mjs run fixtures/local
TYPE    RESOURCE        VALUE
address local-socket    ws://127.0.0.1:42847/live
address local-api       http://127.0.0.1:39783
function        Local-Function-44403110b970     ready
function        Local-HookHandler-b6d82d4363ee  ready
function        Local-SocketFunction-5c26b12f0774       ready
hook    Hook    complete
```

The runner checks every asset entry, refuses links out of the asset, copies the asset to a private run directory, and removes it on shutdown. Where the installed Node supports its permission model, children can read only that copy. Their environment is constructed from the planned function environment and required local settings, not inherited from the caller. This is not a general sandbox for untrusted code: Node's permission model is not a complete security boundary, and function code can still access network services.

Service reporting is heuristic: it names services found in environment references, role policy actions, and SDK client names in JavaScript or JSON files. It cannot prove what code will call, and cannot find every IAM policy arrangement or dynamic SDK use. Set `AWS_ENDPOINT_URL` in the JSON config to pass an endpoint to functions; no services are provisioned. Without it, detected calls may reach AWS or fail. Avoid running untrusted code or supplying real AWS credentials.

Local addresses replace supported API and function URL references. Hook answers are propagated to function environments and hook inputs, and hook dependencies, including those in handler environments, are ordered. Cycles are detected before listeners and handlers start. A missing attribute in a hook's dynamically returned data can only be identified after that hook runs; other unsupported references and resource types remain limitations. HTTP support does not implement all API Gateway routing, authorization, or payload features. Some CDK asset manifest and IAM forms are not supported. Node 24 has not been tested here.

The CLI suppresses hook answer data and function exception text in its output. `--json` emits one startup line; the process remains running until stopped. The SIGTERM test checks child exit and asset cleanup, and a WebSocket test posts a message through the management API. The smoke test uses an OS-assigned port and waits for the listener's readiness message.

Three consecutive whole-suite runs after the final test additions produced:

```text
$ TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 64
# pass 64
# fail 0
# duration_ms 24088.76026
$ TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 64
# pass 64
# fail 0
# duration_ms 22527.672272
$ TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 64
# pass 64
# fail 0
# duration_ms 17827.788094
```

## Added in review (30 December 2026)

- Bodies arrive as API Gateway sends them: text and JSON as text, anything else as base64. Before, every body was base64, and `JSON.parse(event.body)` failed.
- An answer without a `statusCode` is the body itself, sent as JSON, as AWS documents for payload format 2.0.
- Routes with `{parameters}` and `{proxy+}` match, in API Gateway's order, and set `pathParameters`.
- What a function prints, and the message of an error it throws, appears on stderr after `[its name]`.
- The private copies stand in the system's temporary folder, so a `package.json` above the caller's folder no longer decides how they load.
- The hook runner listens on every address again when it is given a cluster host name; on this machine it stays on 127.0.0.1.
- Run on Node 24 and Node 22, without a network.

Still true: whether a hook will return an attribute that something asks for is only known when that hook has run. JWT and IAM routes answer 403, and an HTTP API's CORS settings are not applied.
