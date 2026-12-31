# User pool triggers in a local run

With `provision: true`, the runner makes the app's user pools in the stand-in at `AWS_ENDPOINT_URL`. If a pool's `LambdaConfig` points at functions of the app, the run also offers an address called `Cognito`. The functions get it as `AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER`, so an AWS SDK uses it by itself. It passes every request on to the stand-in and calls these triggers around them:

| Trigger | When |
|---|---|
| `PreSignUp` | before `SignUp` and `AdminCreateUser` |
| `PostConfirmation` | after `ConfirmSignUp`, `AdminConfirmSignUp` and `ConfirmForgotPassword`, and after a sign-up that `autoConfirmUser` confirms |
| `PreAuthentication`, `PostAuthentication` | around `InitiateAuth` and `AdminInitiateAuth` with a password |

- A `PreSignUp` or `PreAuthentication` function that throws refuses the call with `UserLambdaValidationException`, and the stand-in never sees the request. After any other trigger the change is already made, as on AWS.
- `autoConfirmUser`, `autoVerifyEmail` and `autoVerifyPhone` are followed for `SignUp`.
- A trigger has five seconds to answer.
- Passwords, codes and tokens are not in the events, and the runner does not log them.

People in the `users` setting count as signed up. After the functions can run, `PreSignUp` and `PostConfirmation` run once for each user that is new. An app that writes its own user record in `PostConfirmation` therefore starts with one. If a trigger refuses, the start stops and the user is not kept, so the next start tries again.

Signed operations must be signed with the keys of the run. Those that a browser calls itself, such as `SignUp` and `InitiateAuth`, are accepted unsigned. With `--watch` the address stays, and existing users are not signed up again.

## Different from AWS

- `CustomMessage`, `PreTokenGeneration`, `UserMigration` and the challenge triggers are not called. The run lists them as unavailable.
- Only password sign-ins call the authentication triggers. SRP and the hosted sign-in page do not.
- `PreAuthentication` is not called for a user that does not exist.
- A trigger is called once. AWS tries up to three times when a function does not answer.
- For users from the `users` setting, `autoConfirmUser` and the verify answers are ignored: they are always confirmed, with a verified email.
