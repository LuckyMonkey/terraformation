# Terraformation

Terraformation reads what AWS CDK synthesizes (CloudFormation templates in a cloud assembly) and writes Terraform for
a small self-hosted platform instead of AWS. The app's CDK code does not change: it keeps describing AWS, and
Terraformation adapts each AWS concept to the platform's own pieces.

It is the infrastructure member of a family of adaptors that share one rule: *adapt an AWS concept to the platform
cleanly, while the app stays agnostic*.
- [Keyclognito](https://github.com/LuckyMonkey/keyclognito) adapts Cognito to Keycloak.
- Terraformation adapts CloudFormation to the platform's Terraform.

## Why

CDK apps are written once and deployed to AWS through CloudFormation. Running the same app on your own hardware usually
means rewriting its infrastructure by hand, and the two copies drift apart. Terraformation keeps the CDK app as the
single source and treats CloudFormation as an input format.

## How it works

```
cdk synth ──▶ cdk.out/ (manifest.json + *.template.json)
                   │
            terraformation plan cdk.out --target fridge
                   │
                   ├─▶ out/<deployment>/main.tf        Terraform root for the platform
                   ├─▶ out/<deployment>/workloads/*.json  one spec per workload
                   └─▶ out/<deployment>/REPORT.md      every resource, and what became of it
```

1. **Read** the cloud assembly: `manifest.json`, every stack's template, and their dependency order.
2. **Resolve** CloudFormation's intrinsic functions offline: `Ref`, `Fn::GetAtt`, `Fn::Sub`, `Fn::Join`,
   `Fn::Select`, `Fn::Split`, `Fn::If`, `Fn::ImportValue` across stacks through `Outputs`/`Export`, `Conditions`, and
   `Parameters` with defaults. A value that only exists in AWS (an ARN, an account id) becomes a stable placeholder
   that the target replaces with its own name.
3. **Build a graph** of resources and their references.
4. **Map** each resource through the target's adaptor table into exactly one outcome:
   - **mapped**: becomes a platform resource;
   - **folded**: absorbed into another, such as a Lambda's IAM role, log group and invoke permissions folding into
     its workload;
   - **not mapped**: listed in the report with the reason.

   Nothing is dropped silently.
5. **Write** a Terraform root plus `REPORT.md`. The output is deterministic: the same assembly gives byte-identical
   files.

No AWS calls, no credentials, no network. Node 24, no dependencies.

## The fridge target

The first target is the fridge platform: Kubernetes (K3s) behind a Caddy router, a Terraform provider with an app
module that takes a Deployment and a Service, Keycloak for identity, and plain containers for state.

| AWS concept | On the platform | Phase |
|---|---|---|
| `AWS::Lambda::Function` (Node) | a workload running the function's bundled asset in a Node 24 container, with a small Lambda-style invoke loop | 1 |
| `AWS::ECS::TaskDefinition` / `Cluster` | a workload per container definition | 1 |
| `AWS::RDS::DBInstance` (Postgres) | a Postgres 16 workload with a persistent data volume | 1 |
| `AWS::SecretsManager::Secret` (+ attachment) | a generated Kubernetes secret, never written into Terraform | 1 |
| `AWS::Cognito::UserPool`, `UserPoolClient`, `UserPoolDomain` | Keyclognito configuration (issuer, client, redirect URIs, providers) | 1 |
| `AWS::S3::Bucket` (+ policy) | a storage volume behind an S3-compatible adapter | 1 |
| `AWS::IAM::Role` / `Policy`, `AWS::Logs::LogGroup`, `AWS::Lambda::Permission`, `AWS::CDK::Metadata` | folded into the workload they serve; IAM becomes an allow-list in the report | 1 |
| `AWS::EC2::*` (VPC, subnets, routes, gateways, endpoints, security groups) | folded: the platform has its own network; security-group rules are reported as allowed connections | 1 |
| `AWS::ApiGatewayV2::*` HTTP API (routes, integrations, JWT authorizers) | router routes to workloads; JWT checks against Keyclognito's JWKS | 2 |
| `AWS::ApiGatewayV2::*` WebSocket API | a WebSocket gateway workload | 2 |
| `AWS::CloudFront::*` (distribution, functions, key-value store, policies) | static site served by the router, with routing rules | 2 |
| `AWS::SQS::Queue` (+ policy, redrive) | a queue on the platform's Redis-compatible adapter | 2 |
| `AWS::DynamoDB::Table` / `GlobalTable` | a DynamoDB-compatible adapter table description | 2 |
| `Custom::S3BucketNotifications` / `Custom::S3AutoDeleteObjects` | storage notifications / development no-op | 2 |
| `AWS::StepFunctions::StateMachine` | listed; a small state-machine runner later | 3 |
| `Custom::*` and `AWS::CloudFormation::CustomResource` | deploy-time hooks run once by the target, if their handler is a mapped function | 3 |
| `AWS::BedrockAgentCore::*` and other AWS-only services | not mapped (reported) | — |

## Fixtures

`fixtures/task-board/{dev,prod}` are the cloud assemblies of the public
[aws-studio-starter-projects](https://github.com/drmatt13/aws-studio-starter-projects) Task Board starter, synthesized
offline with a placeholder account `111111111111`: 13 production stacks, 279 resources, 50 resource types. Golden
tests run against them.

## Status

Phase 2 adapter descriptions are in progress; see `docs/REPORT-0.2.md` for coverage and remaining limitations.
