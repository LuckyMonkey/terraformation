# Terraformation 0.9: a real production app, run locally

The Task Board starter's production build (13 stacks, 28 application functions, 27 of them Node) was run on moto, a throwaway
Postgres 16 and this runner, in containers without a network. Its code was not changed. What it did:

- A wrong password is refused; the right one gives a token. Routes with a JWT authorizer refuse a missing token.
- The board is created in Postgres through the app's own function: six tasks. As VIEWER the two confidential ones are gone;
  as OWNER they are back. A task can be added. GraphQL answers.
- The WebSocket opens with a token and is refused without one.

The run showed what was missing, and this version adds it: `values`, `hooksDone`, `environment` and `sdk` in the `--config`
file, one error that lists every missing part, `issuers` for a function's own `fetch`, and Cognito's fixed key address for
stand-ins without a discovery document. Functions now always have `AWS_REGION`, and placeholder credentials when
`AWS_ENDPOINT_URL` is set, as they would on AWS. One fault was found and fixed: the WebSocket gateway dropped the
authorizer's `principalId`, so functions could not tell who had connected.

## Limits

- Not run: the container-image Python function, the two ECS tasks, the website (CloudFront), Bedrock AgentCore, and the
  database-login hook, which accepts only Amazon's certificates. The state machine was not exercised.
- Cognito is not provisioned: make the pool, client and users yourself. Its triggers are not called.
- `issuers` changes `fetch` with a string or URL inside a function. A library that uses `node:https` still goes to the real
  address.
- `sdk` gives functions read access to that folder. Its version is your choice; AWS's changes over time.
