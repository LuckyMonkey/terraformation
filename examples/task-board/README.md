# Task Board, without AWS

The public [aws-studio-starter-projects](https://github.com/drmatt13/aws-studio-starter-projects) Task Board, production build:
13 stacks, 28 application functions, a Postgres database, Cognito sign-in, HTTP and WebSocket APIs. Nothing in the app is
changed. The app's code is not in this folder.

1. In the starter's `cdk-app`: `npx cdk synth -c prodDeployment=true`.
2. Start [moto](https://docs.getmoto.org) on port 5000 and Postgres 16 on 5432, both on loopback only. The app signs in to
   the database as `app_user` without a password, so Postgres must trust local connections: use a throwaway one.
3. Create the role `app_user` and the tables: the SQL is in `packages/database/prisma/migrations/app/*/ops.json`, in
   order of folder name, under `execute`.
4. In moto, create a user pool, a client that allows `USER_PASSWORD_AUTH`, and a user with a permanent password. Add that
   user to the `users` table: on AWS a sign-up trigger does this, and a user made by an administrator does not set it off.
5. Install the SDK somewhere: `npm i @aws-sdk/client-cognito-identity-provider @aws-sdk/client-ecs @aws-sdk/client-s3 @aws-sdk/client-sqs @aws-sdk/rds-signer`.
6. Put the pool, the client and the SDK folder in [`config.json`](config.json), then
   `terraformation run cdk.out --config config.json`.

`PRIMARY_DATABASE_AUTH` is removed because the app would otherwise ask for an RDS sign-in token and accept only Amazon's
certificates; without it the app connects as it does in development. The database-login hook has the same limit, so it is
done by hand in step 3.

Browser requests need the header `Origin: https://board.example.test`: the app answers only its own website.
