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

module "receipt-indexer" {
  source = "../../modules/fridge-app"
  name = "receipt-indexer"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/receipt-indexer.deploy.json"))
  service = jsondecode(file("workloads/receipt-indexer.svc.json"))
  volumes = jsondecode(file("workloads/receipt-indexer.deploy.json")).spec.template.spec.volumes
}

module "connect-fn" {
  source = "../../modules/fridge-app"
  name = "connect-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/connect-fn.deploy.json"))
  service = jsondecode(file("workloads/connect-fn.svc.json"))
  volumes = jsondecode(file("workloads/connect-fn.deploy.json")).spec.template.spec.volumes
}

module "disconnect-fn" {
  source = "../../modules/fridge-app"
  name = "disconnect-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/disconnect-fn.deploy.json"))
  service = jsondecode(file("workloads/disconnect-fn.svc.json"))
  volumes = jsondecode(file("workloads/disconnect-fn.deploy.json")).spec.template.spec.volumes
}

module "default-fn" {
  source = "../../modules/fridge-app"
  name = "default-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/default-fn.deploy.json"))
  service = jsondecode(file("workloads/default-fn.svc.json"))
  volumes = jsondecode(file("workloads/default-fn.deploy.json")).spec.template.spec.volumes
}

module "notify-fn" {
  source = "../../modules/fridge-app"
  name = "notify-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/notify-fn.deploy.json"))
  service = jsondecode(file("workloads/notify-fn.svc.json"))
  volumes = jsondecode(file("workloads/notify-fn.deploy.json")).spec.template.spec.volumes
}

module "socket-auth-fn" {
  source = "../../modules/fridge-app"
  name = "socket-auth-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/socket-auth-fn.deploy.json"))
  service = jsondecode(file("workloads/socket-auth-fn.svc.json"))
  volumes = jsondecode(file("workloads/socket-auth-fn.deploy.json")).spec.template.spec.volumes
}

module "warm-cache-fn" {
  source = "../../modules/fridge-app"
  name = "warm-cache-fn"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/warm-cache-fn.deploy.json"))
  service = jsondecode(file("workloads/warm-cache-fn.svc.json"))
  volumes = jsondecode(file("workloads/warm-cache-fn.deploy.json")).spec.template.spec.volumes
}

module "reserve-stock" {
  source = "../../modules/fridge-app"
  name = "reserve-stock"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/reserve-stock.deploy.json"))
  service = jsondecode(file("workloads/reserve-stock.svc.json"))
  volumes = jsondecode(file("workloads/reserve-stock.deploy.json")).spec.template.spec.volumes
}

module "charge-card" {
  source = "../../modules/fridge-app"
  name = "charge-card"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/charge-card.deploy.json"))
  service = jsondecode(file("workloads/charge-card.svc.json"))
  volumes = jsondecode(file("workloads/charge-card.deploy.json")).spec.template.spec.volumes
}

module "seed-catalog-handler" {
  source = "../../modules/fridge-app"
  name = "seed-catalog-handler"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/seed-catalog-handler.deploy.json"))
  service = jsondecode(file("workloads/seed-catalog-handler.svc.json"))
  volumes = jsondecode(file("workloads/seed-catalog-handler.deploy.json")).spec.template.spec.volumes
}

module "seed-catalog-check" {
  source = "../../modules/fridge-app"
  name = "seed-catalog-check"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/seed-catalog-check.deploy.json"))
  service = jsondecode(file("workloads/seed-catalog-check.svc.json"))
  volumes = jsondecode(file("workloads/seed-catalog-check.deploy.json")).spec.template.spec.volumes
}

module "ws-socket-api-2c0c4dae" {
  source = "../../modules/fridge-app"
  name = "ws-socket-api-2c0c4dae"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/ws-socket-api-2c0c4dae.deploy.json"))
  service = jsondecode(file("workloads/ws-socket-api-2c0c4dae.svc.json"))
  volumes = jsondecode(file("workloads/ws-socket-api-2c0c4dae.deploy.json")).spec.template.spec.volumes
}

module "sfn-order-flow-531ad456" {
  source = "../../modules/fridge-app"
  name = "sfn-order-flow-531ad456"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/sfn-order-flow-531ad456.deploy.json"))
  service = jsondecode(file("workloads/sfn-order-flow-531ad456.svc.json"))
  volumes = jsondecode(file("workloads/sfn-order-flow-531ad456.deploy.json")).spec.template.spec.volumes
}

module "sfn-shelf-summary-5366e157" {
  source = "../../modules/fridge-app"
  name = "sfn-shelf-summary-5366e157"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/sfn-shelf-summary-5366e157.deploy.json"))
  service = jsondecode(file("workloads/sfn-shelf-summary-5366e157.svc.json"))
  volumes = jsondecode(file("workloads/sfn-shelf-summary-5366e157.deploy.json")).spec.template.spec.volumes
}

module "sfn-nightly-report-7186caa9" {
  source = "../../modules/fridge-app"
  name = "sfn-nightly-report-7186caa9"
  namespace = var.namespace
  environment = var.environment
  image = "fridge-node:24"
  deployment = jsondecode(file("workloads/sfn-nightly-report-7186caa9.deploy.json"))
  service = jsondecode(file("workloads/sfn-nightly-report-7186caa9.svc.json"))
  volumes = jsondecode(file("workloads/sfn-nightly-report-7186caa9.deploy.json")).spec.template.spec.volumes
}
