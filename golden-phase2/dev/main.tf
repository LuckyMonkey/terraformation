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
