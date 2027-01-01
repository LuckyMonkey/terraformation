# User pool triggers in a local run

With `provision: true`, the runner makes the app's user pools in the stand-in at `AWS_ENDPOINT_URL`. If a pool's `LambdaConfig` points at functions of the app, the run also offers an address called `Cognito`. The functions get it as `AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER`, so an AWS SDK uses it by itself. It passes every request on to the stand-in and calls these triggers around them:

| Trigger | When |
|---|---|
| `PreSignUp` | before `SignUp` and `AdminCreateUser` |
| `PostConfirmation` | after `ConfirmSignUp`, `AdminConfirmSignUp` and `ConfirmForgotPassword`, and after a sign-up that `autoConfirmUser` confirms |
| `PreAuthentication`, `PostAuthentication` | around `InitiateAuth` and `AdminInitiateAuth` with a password |
| `PreTokenGeneration`, `PreTokenGenerationConfig` | before tokens are given out: sign-in, refresh, and the last answer to a challenge |
| `UserMigration` | when somebody the pool does not know signs in with a password or calls `ForgotPassword` |
| `CustomMessage` | after `SignUp`, `AdminCreateUser` and `ForgotPassword`, when AWS would send a message |

- A `PreSignUp` or `PreAuthentication` function that throws refuses the call with `UserLambdaValidationException`, and the stand-in never sees the request. After any other trigger the change is already made, as on AWS.
- `autoConfirmUser`, `autoVerifyEmail` and `autoVerifyPhone` are followed for `SignUp`.
- `PreTokenGeneration` can change claims, groups, roles and, from version 2 on, claims and scopes of the access token, by the same table as on AWS: `sub`, `aud` of an ID token and others stay as they are. A changed token is signed again with a key of this run. The pool's `jwks.json` at the `Cognito` address holds that key next to those of the stand-in, and JWT authorizers and functions read it there. Calls that send a changed access token, such as `GetUser`, reach the stand-in with its own token.
- A trigger has five seconds to answer.
- `UserMigration` answers with `userAttributes`, and the user is made in the stand-in. With `finalUserStatus: 'CONFIRMED'` the sign-in goes on with the same password. Without it the sign-in gets `PasswordResetRequiredException` until the user has set a new password with `ForgotPassword`; that needs a verified email or phone number. Two sign-ins at once ask the function once. A function that answers without `userAttributes` does not know the user, and the stand-in refuses the sign-in.
- `CustomMessage` sends nothing. The terminal shows the message with `{####}` in place of the code, and says so when a placeholder is missing or a text is longer than AWS allows.
- Only `UserMigration_Authentication` holds the password, as on AWS. Codes and tokens are in no event. The runner logs none of them.

People in the `users` setting count as signed up. After the functions can run, `PreSignUp` and `PostConfirmation` run once for each user that is new. An app that writes its own user record in `PostConfirmation` therefore starts with one. If a trigger refuses, the start stops and the user is not kept, so the next start tries again.

Signed operations must be signed with the keys of the run. Those that a browser calls itself, such as `SignUp` and `InitiateAuth`, are accepted unsigned. With `--watch` the address stays, and existing users are not signed up again.

## Different from AWS

- The challenge triggers and the custom senders are not called. The run lists them as unavailable.
- `CustomMessage` is not called for `ResendConfirmationCode`, for changed or verified attributes, or for MFA codes.
- A migrated user's password must follow the pool's policy, because the stand-in checks it. AWS does not. If the stand-in does not take the user, the sign-in gets `UserNotFoundException` and the terminal says why.
- `messageAction`, `desiredDeliveryMediums`, `forceAliasCreation` and `enableSMSMFA` in the answer of `UserMigration` are ignored, and no welcome message is made. `PreSignUp` and `PreAuthentication` are not called for a user that is being migrated; `PostAuthentication` is. AWS does not document which triggers it calls then.
- When the stand-in does not know `GetTokensFromRefreshToken`, the older `REFRESH_TOKEN_AUTH` gets the tokens. For a client with refresh token rotation the answer then holds the same refresh token again: it is not replaced and the old one is not refused. Clients with a secret are not helped this way.
- Only password sign-ins call the authentication triggers. SRP does not. The hosted sign-in page calls no trigger.
- Changed tokens are valid until the runner stops: it makes a new key at each start. A reload with `--watch` keeps it.
- If you set the pool's address in `issuers` yourself, the runner leaves it alone. Keys are then read there, so changed tokens are not accepted.
- `PreAuthentication` is not called for a user that does not exist.
- A trigger is called once. AWS tries up to three times when a function does not answer.
- For users from the `users` setting, `autoConfirmUser` and the verify answers are ignored: they are always confirmed, with a verified email.
