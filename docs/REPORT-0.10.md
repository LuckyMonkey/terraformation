# Terraformation 0.10: local Cognito provisioning

With `provision: true`, the local provisioner creates or reuses Cognito user pools, clients and domains. It passes the supported pool name, username and alias attributes, auto-verification, policies, schema and MFA settings, and the supported client authentication flows, token validity and units, OAuth settings and identity providers. Other template properties are listed as unavailable. Pool IDs, ARNs, provider names and URLs, client IDs and domain names can be used in references. A given resource value takes precedence over provisioning it.

Pools and clients are looked up by name; duplicate names are refused. Explicitly requested settings that can be compared are checked against the existing resource, and differences stop the run. A domain already attached to another pool is refused. This is not a general reconciliation engine: omitted settings and service defaults are not compared. Resources are retained on exit.

For provisioned pools, the runner maps the template's Cognito issuer to the local endpoint and pool ID for JWT checks and function `fetch` calls. An explicit `issuers` entry takes precedence. As in 0.9, this does not rewrite libraries using `node:https` directly. `users` can seed confirmed users with suppressed invitations and permanent passwords; existing users are left untouched. Known passwords are redacted from function logs and provisioning errors do not include them. Application responses remain the application's responsibility. Cognito triggers are not called; a pool that has triggers says so in the list of unavailable parts.

## Verification

The tests use a signed-request loopback stand-in. They cover creation and repeat use, changed settings, duplicate names, caller-provided values, user seeding and redaction, a function signing in, and JWT route acceptance and rejection for different pools. The stand-in models only the operations used in these tests; it is not Cognito.

The writing session had no moto. The reviewing session then ran a pool with a custom attribute, a client, a domain and a seeded user against `motoserver/moto` on Node 24: they were created, the references resolved, the user signed in with the custom claim, a second run reused all three, and a changed password policy stopped the run. That trial found one fault, now fixed: Cognito returns a custom attribute as `custom:<name>`, so the second run was refused. The stand-in now does the same.

Before the review, three consecutive full runs of `TMPDIR="$PWD/.test-tmp" node --test` passed. The temporary directory contained a `package.json` with `{"type":"commonjs"}` so fixture handlers did not inherit the repository's module setting.

| Run | Tests | Passed | Failed | Duration (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 95 | 95 | 0 | 40148.227066 |
| 2 | 95 | 95 | 0 | 32581.935877 |
| 3 | 95 | 95 | 0 | 31996.233782 |
