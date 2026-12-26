# Terraformation 0.1 report

Round 2 makes the phase-1 output executable-shaped rather than placeholder-shaped. It remains Node built-ins only,
offline, and makes no AWS calls.

## Changes

1. Lambda Deployments now carry the handler, runtime, asset hash label and `TFM_ASSET`, resolved environment, runner
   command, `/var/task` asset volume, and scale-to-zero label. `runtime/lambda-runner.mjs` serves `POST /invoke`.
   ECS workloads carry their container image, command, environment, resources, and ports.
2. Workload names remove CDK suffixes, stay readable, are DNS-1123 labels of at most 63 characters, and receive a
   stable short hash only on collision.
3. Custom-resource provider Lambdas are found from `ServiceToken` references. The provider `onEvent`, `isComplete`,
   and `onTimeout` helpers fold into their custom resource; the custom resource remains not-mapped for phase 3.
4. Lambda replicas are zero with `fridge.run/scale-to-zero: "true"`; ECS and Postgres replicas remain one.
5. Terraform modules use `var.environment` (default `dev`), load deployment and service JSON, derive volumes from
   the Deployment, restrict the provider to the namespace, and include a commented local-backend example.
6. Tests now compare both fixture goldens, check byte determinism, scan output for unresolved values, validate names,
   verify the RDS persistent volume and generated Secret reference, and invoke the runner with a fixture handler.
7. Mapping and writing code is split into named steps, with comments for the CDK suffix and the platform-specific
   generated Secret behavior.

## Prod totals

The prod fixture has 279 resources in 13 stacks. Provider helper Lambdas that were previously runtime workloads now
fold into their custom resources, so the new totals are:

| Outcome | Count |
|---|---:|
| mapped | 35 |
| folded | 185 |
| not-mapped | 59 |

The complete per-resource report is [the prod golden report](../test/golden/prod/REPORT.md).

## Output excerpts

The generated Terraform root contains:

```hcl
provider "fridge" {
  namespace = var.namespace
  allowed_namespaces = [var.namespace]
}

variable "environment" {
  type = string
  default = "dev"
}

module "cognito-pre-sign-up-trigger" {
  source = "../../modules/fridge-app"
  name = "cognito-pre-sign-up-trigger"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/cognito-pre-sign-up-trigger.deploy.json"))
  service = jsondecode(file("workloads/cognito-pre-sign-up-trigger.svc.json"))
  volumes = jsondecode(file("workloads/cognito-pre-sign-up-trigger.deploy.json")).spec.template.spec.volumes
}
```

A Lambda Deployment includes the invoke loop, asset metadata, and scale-to-zero behavior:

```json
{
  "metadata": { "labels": { "app": "cognito-pre-sign-up-trigger", "fridge.run/asset": "...", "fridge.run/handler": "index.lambdaHandler", "fridge.run/runtime": "nodejs24.x" } },
  "spec": {
    "replicas": 0,
    "template": {
      "metadata": { "labels": { "fridge.run/scale-to-zero": "true" } },
      "spec": { "containers": [{ "image": "fridge-node:24", "command": ["node", "/tfm/lambda-runner.mjs"], "env": [{ "name": "TFM_ASSET", "value": "..." }] }] }
    }
  }
}
```

The RDS Deployment has one replica, a persistent volume, and a generated Secret reference rather than a password:

```json
{
  "spec": {
    "replicas": 1,
    "template": {
      "spec": {
        "containers": [{ "image": "postgres:16", "env": [{ "name": "POSTGRES_PASSWORD", "valueFrom": { "secretKeyRef": { "name": "postgres-database-password", "key": "password" } } }] }],
        "volumes": [{ "name": "postgres-database-data", "persistentVolumeClaim": { "claimName": "postgres-database-data" } }]
      }
    }
  }
}
```

## Verification

`node --test` passed 7 tests in the available Node `v22.23.2`. Node 24 was not on PATH; the code targets Node 24 and
the Lambda image and runner use Node 24 semantics. Claude can re-run the same suite in `node:24`.

## Review (Claude, 25 Dec)

Run by the reviewer in a no-network `node:24-bookworm-slim` container: `npm test` 7/7 pass; `plan` on both
fixtures twice gives byte-identical output (dev 15 files, prod 67); no `Fn::`, `Ref`, token or `AWS::` strings left in
the output; all 31 prod workload names are valid DNS-1123 labels of at most 63 characters; all 28 Lambdas start at 0
replicas with the scale-to-zero label; container env is a list with no password literals. `allowed_namespaces` matches
the fridge provider's schema (`provider.go`). The runner listens on 0.0.0.0:8080 inside its pod and imports only the
handler module named by the Deployment.

Follow-ups for round 3:
1. ECS task-definition names keep CDK hash scraps (`db-migrate5-ad6-f72-d-main`, `invocation-test-task-f562-c16-d-main`):
   strip the hash the same way as for Lambdas (`db-migrate`, `invocation-test-task`).
2. Those two tasks and `postgres-database` carry no `command`: fine where the image's own entrypoint is meant (Postgres),
   but say so in the report for the two ECS tasks, or carry the task definition's `Command`/`EntryPoint`.
3. Next phase: run one generated Lambda end to end on the fridge dev namespace (scale up, invoke, scale back to 0).
