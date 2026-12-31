# Notes example

This synthesized assembly has a public greeting, a note by ID, a JWT-protected profile, and a custom resource that supplies the greeting. No AWS services are created.

Run the offline integration test, which creates a temporary signing key and local identity provider:

```sh
node --test test/notes.test.mjs
```

To run it with your own OpenID provider, write a JSON config mapping `https://identity.example` to its address, then run:

```sh
node src/cli.mjs run examples/notes --config /path/to/config.json
```

Call `GET /`, `GET /notes/example`, and `GET /me` at the printed address. The last route requires an RS256 token with issuer `https://identity.example`, audience `notes-client`, and scope `notes:read`.
