# Terraformation 0.7: local sign-in and CORS

The local HTTP API runner verifies JWT authorizers using OpenID discovery and the advertised JWKS. It accepts RS256 signatures, checks issuer, audience (or client ID when audience is absent), expiration, not-before and issued-at times, and requires at least one configured route scope. The Lambda event carries string-valued claims and the token's scopes. Missing or invalid tokens receive 401; insufficient scope receives 403. Discovery or key-fetch failures refuse access. Keys are cached per issuer and refreshed once when a key ID is unknown. A config file can map the original issuer to a local discovery base with `{"issuers":{"https://identity.example":"http://127.0.0.1:1234"}}`; issuer validation still uses the original issuer. HTTP and WebSocket listeners remain on loopback.

HTTP API CORS configuration handles preflight requests without invoking the function and supplies configured headers on other responses, overriding the function's CORS headers. Unsupported HTTP route authorizers, including REQUEST and AWS_IAM, are refused and reported. Startup checks references in function environments, hook inputs, API Gateway resources and function URLs before opening listeners or invoking hooks; hook-returned attributes can only be checked after the hook runs.

`examples/notes` is a synthesized, dependency-free app with a public greeting, parameterized note, JWT-protected profile and custom resource. Its test starts a local OpenID provider and signs tokens with test-generated keys. No files under `src/targets` or golden files were changed.

## Verification

On Node v22.23.2, the complete suite was run three consecutive times after the final code changes:

```text
TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 68
# pass 68
# fail 0
# duration_ms 13527.855523

TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 68
# pass 68
# fail 0
# duration_ms 11542.539699

TMPDIR="$PWD/.test-tmp" nice -n 15 node --test
# tests 68
# pass 68
# fail 0
# duration_ms 13223.492915
```

The tests use loopback identity and application servers and do not require external services. In review the suite was also run in containers without a network, on Node 24 and Node 22, three times each: 68 passed, 0 failed.

## Limits

Keys are kept for two hours and refreshed on an unknown key ID. Claims that are lists or objects reach the function as JSON text; AWS does not document the form it uses, so check any code that reads `cognito:groups` against a real event. Only the first configured JWT identity source is used, supporting header and query-string sources. REQUEST and AWS_IAM HTTP authorization are not implemented. This is still an experimental local runner, not a complete API Gateway implementation or a security sandbox for untrusted function code. Services are not provisioned, and functions can access the network; see the 0.6 report for the remaining runtime limitations.
