terraform {
  required_providers {
    fridge = {
      source = "fridge.run/fridge/fridge"
    }
  }
}

provider "fridge" {
  namespace = var.namespace
  allowed_namespaces = [var.namespace]
}

variable "namespace" {
  type = string
}

variable "environment" {
  type = string
  default = "dev"
}

# backend "local" {}

module "framework-database-login-handler" {
  source = "../../modules/fridge-app"
  name = "framework-database-login-handler"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/framework-database-login-handler.deploy.json"))
  service = jsondecode(file("workloads/framework-database-login-handler.svc.json"))
  volumes = jsondecode(file("workloads/framework-database-login-handler.deploy.json")).spec.template.spec.volumes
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

module "cognito-custom-message" {
  source = "../../modules/fridge-app"
  name = "cognito-custom-message"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/cognito-custom-message.deploy.json"))
  service = jsondecode(file("workloads/cognito-custom-message.svc.json"))
  volumes = jsondecode(file("workloads/cognito-custom-message.deploy.json")).spec.template.spec.volumes
}

module "cognito-pre-token-generation" {
  source = "../../modules/fridge-app"
  name = "cognito-pre-token-generation"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/cognito-pre-token-generation.deploy.json"))
  service = jsondecode(file("workloads/cognito-pre-token-generation.svc.json"))
  volumes = jsondecode(file("workloads/cognito-pre-token-generation.deploy.json")).spec.template.spec.volumes
}

module "cognito-post-confirmation-trigger" {
  source = "../../modules/fridge-app"
  name = "cognito-post-confirmation-trigger"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/cognito-post-confirmation-trigger.deploy.json"))
  service = jsondecode(file("workloads/cognito-post-confirmation-trigger.svc.json"))
  volumes = jsondecode(file("workloads/cognito-post-confirmation-trigger.deploy.json")).spec.template.spec.volumes
}

module "invocation-test-step" {
  source = "../../modules/fridge-app"
  name = "invocation-test-step"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/invocation-test-step.deploy.json"))
  service = jsondecode(file("workloads/invocation-test-step.svc.json"))
  volumes = jsondecode(file("workloads/invocation-test-step.deploy.json")).spec.template.spec.volumes
}

module "stack-hook-example" {
  source = "../../modules/fridge-app"
  name = "stack-hook-example"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/stack-hook-example.deploy.json"))
  service = jsondecode(file("workloads/stack-hook-example.svc.json"))
  volumes = jsondecode(file("workloads/stack-hook-example.deploy.json")).spec.template.spec.volumes
}

module "agent-core-tools-add-numbers" {
  source = "../../modules/fridge-app"
  name = "agent-core-tools-add-numbers"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/agent-core-tools-add-numbers.deploy.json"))
  service = jsondecode(file("workloads/agent-core-tools-add-numbers.svc.json"))
  volumes = jsondecode(file("workloads/agent-core-tools-add-numbers.deploy.json")).spec.template.spec.volumes
}

module "agent-core-tools-multiply-numbers" {
  source = "../../modules/fridge-app"
  name = "agent-core-tools-multiply-numbers"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/agent-core-tools-multiply-numbers.deploy.json"))
  service = jsondecode(file("workloads/agent-core-tools-multiply-numbers.svc.json"))
  volumes = jsondecode(file("workloads/agent-core-tools-multiply-numbers.deploy.json")).spec.template.spec.volumes
}

module "agent-core-runtime-metadata-handler" {
  source = "../../modules/fridge-app"
  name = "agent-core-runtime-metadata-handler"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/agent-core-runtime-metadata-handler.deploy.json"))
  service = jsondecode(file("workloads/agent-core-runtime-metadata-handler.svc.json"))
  volumes = jsondecode(file("workloads/agent-core-runtime-metadata-handler.deploy.json")).spec.template.spec.volumes
}

module "agent-core-runtime-metadata-completion" {
  source = "../../modules/fridge-app"
  name = "agent-core-runtime-metadata-completion"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/agent-core-runtime-metadata-completion.deploy.json"))
  service = jsondecode(file("workloads/agent-core-runtime-metadata-completion.svc.json"))
  volumes = jsondecode(file("workloads/agent-core-runtime-metadata-completion.deploy.json")).spec.template.spec.volumes
}

module "sign-in" {
  source = "../../modules/fridge-app"
  name = "sign-in"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/sign-in.deploy.json"))
  service = jsondecode(file("workloads/sign-in.svc.json"))
  volumes = jsondecode(file("workloads/sign-in.deploy.json")).spec.template.spec.volumes
}

module "sign-out" {
  source = "../../modules/fridge-app"
  name = "sign-out"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/sign-out.deploy.json"))
  service = jsondecode(file("workloads/sign-out.svc.json"))
  volumes = jsondecode(file("workloads/sign-out.deploy.json")).spec.template.spec.volumes
}

module "o-auth-callback" {
  source = "../../modules/fridge-app"
  name = "o-auth-callback"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/o-auth-callback.deploy.json"))
  service = jsondecode(file("workloads/o-auth-callback.svc.json"))
  volumes = jsondecode(file("workloads/o-auth-callback.deploy.json")).spec.template.spec.volumes
}

module "verify-session" {
  source = "../../modules/fridge-app"
  name = "verify-session"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/verify-session.deploy.json"))
  service = jsondecode(file("workloads/verify-session.svc.json"))
  volumes = jsondecode(file("workloads/verify-session.deploy.json")).spec.template.spec.volumes
}

module "refresh" {
  source = "../../modules/fridge-app"
  name = "refresh"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/refresh.deploy.json"))
  service = jsondecode(file("workloads/refresh.svc.json"))
  volumes = jsondecode(file("workloads/refresh.deploy.json")).spec.template.spec.volumes
}

module "mfa" {
  source = "../../modules/fridge-app"
  name = "mfa"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/mfa.deploy.json"))
  service = jsondecode(file("workloads/mfa.svc.json"))
  volumes = jsondecode(file("workloads/mfa.deploy.json")).spec.template.spec.volumes
}

module "graph-ql-api" {
  source = "../../modules/fridge-app"
  name = "graph-ql-api"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/graph-ql-api.deploy.json"))
  service = jsondecode(file("workloads/graph-ql-api.svc.json"))
  volumes = jsondecode(file("workloads/graph-ql-api.deploy.json")).spec.template.spec.volumes
}

module "python-example" {
  source = "../../modules/fridge-app"
  name = "python-example"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/python-example.deploy.json"))
  service = jsondecode(file("workloads/python-example.svc.json"))
  volumes = jsondecode(file("workloads/python-example.deploy.json")).spec.template.spec.volumes
}

module "demo-board" {
  source = "../../modules/fridge-app"
  name = "demo-board"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/demo-board.deploy.json"))
  service = jsondecode(file("workloads/demo-board.svc.json"))
  volumes = jsondecode(file("workloads/demo-board.deploy.json")).spec.template.spec.volumes
}

module "demo-tasks" {
  source = "../../modules/fridge-app"
  name = "demo-tasks"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/demo-tasks.deploy.json"))
  service = jsondecode(file("workloads/demo-tasks.svc.json"))
  volumes = jsondecode(file("workloads/demo-tasks.deploy.json")).spec.template.spec.volumes
}

module "test-run-task" {
  source = "../../modules/fridge-app"
  name = "test-run-task"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/test-run-task.deploy.json"))
  service = jsondecode(file("workloads/test-run-task.svc.json"))
  volumes = jsondecode(file("workloads/test-run-task.deploy.json")).spec.template.spec.volumes
}

module "frontend-routing-handler" {
  source = "../../modules/fridge-app"
  name = "frontend-routing-handler"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/frontend-routing-handler.deploy.json"))
  service = jsondecode(file("workloads/frontend-routing-handler.svc.json"))
  volumes = jsondecode(file("workloads/frontend-routing-handler.deploy.json")).spec.template.spec.volumes
}

module "connect-route-function" {
  source = "../../modules/fridge-app"
  name = "connect-route-function"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/connect-route-function.deploy.json"))
  service = jsondecode(file("workloads/connect-route-function.svc.json"))
  volumes = jsondecode(file("workloads/connect-route-function.deploy.json")).spec.template.spec.volumes
}

module "authorizer-function" {
  source = "../../modules/fridge-app"
  name = "authorizer-function"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/authorizer-function.deploy.json"))
  service = jsondecode(file("workloads/authorizer-function.svc.json"))
  volumes = jsondecode(file("workloads/authorizer-function.deploy.json")).spec.template.spec.volumes
}

module "default-route-function" {
  source = "../../modules/fridge-app"
  name = "default-route-function"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/default-route-function.deploy.json"))
  service = jsondecode(file("workloads/default-route-function.svc.json"))
  volumes = jsondecode(file("workloads/default-route-function.deploy.json")).spec.template.spec.volumes
}

module "disconnect-route-function" {
  source = "../../modules/fridge-app"
  name = "disconnect-route-function"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/disconnect-route-function.deploy.json"))
  service = jsondecode(file("workloads/disconnect-route-function.svc.json"))
  volumes = jsondecode(file("workloads/disconnect-route-function.deploy.json")).spec.template.spec.volumes
}

module "custom-action-route-function" {
  source = "../../modules/fridge-app"
  name = "custom-action-route-function"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/custom-action-route-function.deploy.json"))
  service = jsondecode(file("workloads/custom-action-route-function.svc.json"))
  volumes = jsondecode(file("workloads/custom-action-route-function.deploy.json")).spec.template.spec.volumes
}

module "invocation-test-task" {
  source = "../../modules/fridge-app"
  name = "invocation-test-task"
  namespace = var.namespace
  environment = var.environment
  image = "111111111111.dkr.ecr.us-east-1.amazonaws.com/cdk-hnb659fds-container-assets-111111111111-us-east-1:c1a7dc73cbe0d9b4715751ee11116899cba4dcb65c0b8654e16fca4e70de310b"
  deployment = jsondecode(file("workloads/invocation-test-task.deploy.json"))
  service = jsondecode(file("workloads/invocation-test-task.svc.json"))
  volumes = jsondecode(file("workloads/invocation-test-task.deploy.json")).spec.template.spec.volumes
}

module "db-migrate" {
  source = "../../modules/fridge-app"
  name = "db-migrate"
  namespace = var.namespace
  environment = var.environment
  image = "111111111111.dkr.ecr.us-east-1.amazonaws.com/cdk-hnb659fds-container-assets-111111111111-us-east-1:34fb34e565480991329293071dc10c8770e2baed61b7db572cb6d343bc155c57"
  deployment = jsondecode(file("workloads/db-migrate.deploy.json"))
  service = jsondecode(file("workloads/db-migrate.svc.json"))
  volumes = jsondecode(file("workloads/db-migrate.deploy.json")).spec.template.spec.volumes
}

module "postgres-database" {
  source = "../../modules/fridge-app"
  name = "postgres-database"
  namespace = var.namespace
  environment = var.environment
  image = "postgres:16"
  deployment = jsondecode(file("workloads/postgres-database.deploy.json"))
  service = jsondecode(file("workloads/postgres-database.svc.json"))
  volumes = jsondecode(file("workloads/postgres-database.deploy.json")).spec.template.spec.volumes
}

module "ws-my-web-socket-api-ca2ff911" {
  source = "../../modules/fridge-app"
  name = "ws-my-web-socket-api-ca2ff911"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/ws-my-web-socket-api-ca2ff911.deploy.json"))
  service = jsondecode(file("workloads/ws-my-web-socket-api-ca2ff911.svc.json"))
  volumes = jsondecode(file("workloads/ws-my-web-socket-api-ca2ff911.deploy.json")).spec.template.spec.volumes
}
