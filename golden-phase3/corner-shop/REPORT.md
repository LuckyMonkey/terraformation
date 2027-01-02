# Terraformation report

| Stack | Logical id | Type | Outcome | Into / reason |
|---|---|---|---|---|
| corner-shop-DataStack | BucketNotificationsHandler050a0587b7544547bf325f094a3db834 | AWS::Lambda::Function | folded | custom resource handler; into corner-shop-DataStack/ReceiptsBucketNotifications |
| corner-shop-DataStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| corner-shop-DataStack | ConnectionsTable | AWS::DynamoDB::GlobalTable | mapped | DynamoDB adapter |
| corner-shop-DataStack | FunctionRole | AWS::IAM::Role | folded | workload or platform target |
| corner-shop-DataStack | OrdersDeadLetters | AWS::SQS::Queue | mapped | queue adapter |
| corner-shop-DataStack | OrdersQueue | AWS::SQS::Queue | mapped | queue adapter |
| corner-shop-DataStack | OrdersTable | AWS::DynamoDB::Table | mapped | DynamoDB adapter |
| corner-shop-DataStack | ReceiptIndexer | AWS::Lambda::Function | mapped | Lambda workload receipt-indexer |
| corner-shop-DataStack | ReceiptsBucket | AWS::S3::Bucket | mapped | storage volume receipts-bucket |
| corner-shop-DataStack | ReceiptsBucketNotifications | Custom::S3BucketNotifications | mapped | S3 adapter notifications |
| corner-shop-DataStack | StockTable | AWS::DynamoDB::Table | mapped | DynamoDB adapter |
| corner-shop-RealtimeStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| corner-shop-RealtimeStack | ConnectFn | AWS::Lambda::Function | mapped | Lambda workload connect-fn |
| corner-shop-RealtimeStack | ConnectIntegration | AWS::ApiGatewayV2::Integration | folded | API gateway description |
| corner-shop-RealtimeStack | ConnectPermission | AWS::Lambda::Permission | folded | workload or platform target |
| corner-shop-RealtimeStack | ConnectRoute | AWS::ApiGatewayV2::Route | folded | API gateway description |
| corner-shop-RealtimeStack | DefaultFn | AWS::Lambda::Function | mapped | Lambda workload default-fn |
| corner-shop-RealtimeStack | DefaultIntegration | AWS::ApiGatewayV2::Integration | folded | API gateway description |
| corner-shop-RealtimeStack | DefaultRoute | AWS::ApiGatewayV2::Route | folded | API gateway description |
| corner-shop-RealtimeStack | DisconnectFn | AWS::Lambda::Function | mapped | Lambda workload disconnect-fn |
| corner-shop-RealtimeStack | DisconnectIntegration | AWS::ApiGatewayV2::Integration | folded | API gateway description |
| corner-shop-RealtimeStack | DisconnectRoute | AWS::ApiGatewayV2::Route | folded | API gateway description |
| corner-shop-RealtimeStack | FunctionRole | AWS::IAM::Role | folded | workload or platform target |
| corner-shop-RealtimeStack | LiveStage | AWS::ApiGatewayV2::Stage | folded | API gateway description |
| corner-shop-RealtimeStack | NotifyFn | AWS::Lambda::Function | mapped | Lambda workload notify-fn |
| corner-shop-RealtimeStack | NotifyIntegration | AWS::ApiGatewayV2::Integration | folded | API gateway description |
| corner-shop-RealtimeStack | NotifyRoute | AWS::ApiGatewayV2::Route | folded | API gateway description |
| corner-shop-RealtimeStack | NotifyRouteResponse | AWS::ApiGatewayV2::RouteResponse | folded | API gateway description |
| corner-shop-RealtimeStack | SocketApi | AWS::ApiGatewayV2::Api | mapped | WebSocket gateway workload |
| corner-shop-RealtimeStack | SocketAuthFn | AWS::Lambda::Function | mapped | Lambda workload socket-auth-fn |
| corner-shop-RealtimeStack | SocketAuthorizer | AWS::ApiGatewayV2::Authorizer | folded | API gateway description |
| corner-shop-RealtimeStack | WarmCacheFn | AWS::Lambda::Function | mapped | Lambda workload warm-cache-fn |
| corner-shop-WorkflowStack | AssistantRegistration | AWS::CloudFormation::CustomResource | not-mapped | deploy-time hook: every input comes from a resource with no stand-in (AWS::BedrockAgentCore::Runtime) |
| corner-shop-WorkflowStack | AssistantRuntime | AWS::BedrockAgentCore::Runtime | not-mapped | no platform stand-in: AWS-only service |
| corner-shop-WorkflowStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| corner-shop-WorkflowStack | ChargeCard | AWS::Lambda::Function | mapped | Lambda workload charge-card |
| corner-shop-WorkflowStack | FunctionRole | AWS::IAM::Role | folded | workload or platform target |
| corner-shop-WorkflowStack | LegacyProvisioning | Custom::LegacyProvisioning | not-mapped | deploy-time hook: its ServiceToken is not a function in this assembly |
| corner-shop-WorkflowStack | NightlyReport | AWS::StepFunctions::StateMachine | mapped | state machine workload sfn-nightly-report-7186caa9; Step Functions SDK starts are available only in a local run; DYNAMODB tasks need a non-AWS endpoint mapping |
| corner-shop-WorkflowStack | OrderFlow | AWS::StepFunctions::StateMachine | mapped | state machine workload sfn-order-flow-531ad456; Step Functions SDK starts are available only in a local run |
| corner-shop-WorkflowStack | ReserveStock | AWS::Lambda::Function | mapped | Lambda workload reserve-stock |
| corner-shop-WorkflowStack | SeedCatalog | Custom::SeedCatalog | mapped | deploy-time hook via seed-catalog-handler (polled via seed-catalog-check) |
| corner-shop-WorkflowStack | SeedCatalogCheck | AWS::Lambda::Function | mapped | Lambda workload seed-catalog-check |
| corner-shop-WorkflowStack | SeedCatalogHandler | AWS::Lambda::Function | mapped | Lambda workload seed-catalog-handler |
| corner-shop-WorkflowStack | SeedProviderframeworkisComplete | AWS::Lambda::Function | folded | custom resource handler; into corner-shop-WorkflowStack/SeedCatalog |
| corner-shop-WorkflowStack | SeedProviderframeworkonEvent | AWS::Lambda::Function | folded | custom resource handler; into corner-shop-WorkflowStack/SeedCatalog |
| corner-shop-WorkflowStack | SeedProviderframeworkonTimeout | AWS::Lambda::Function | folded | custom resource handler; into corner-shop-WorkflowStack/SeedCatalog |
| corner-shop-WorkflowStack | SeedProviderwaiterstatemachine | AWS::StepFunctions::StateMachine | folded | provider-framework waiter; into corner-shop-WorkflowStack/SeedCatalog |
| corner-shop-WorkflowStack | ShelfSummary | AWS::StepFunctions::StateMachine | mapped | state machine workload sfn-shelf-summary-5366e157; Step Functions SDK starts are available only in a local run |
| corner-shop-WorkflowStack | WarmCache | Custom::WarmCache | mapped | deploy-time hook via warm-cache-fn |

## Totals by outcome

| Outcome | Count |
|---|---|
| folded | 23 |
| mapped | 24 |
| not-mapped | 3 |

## Totals by type

| Type | Count |
|---|---|
| AWS::ApiGatewayV2::Api | 1 |
| AWS::ApiGatewayV2::Authorizer | 1 |
| AWS::ApiGatewayV2::Integration | 4 |
| AWS::ApiGatewayV2::Route | 4 |
| AWS::ApiGatewayV2::RouteResponse | 1 |
| AWS::ApiGatewayV2::Stage | 1 |
| AWS::BedrockAgentCore::Runtime | 1 |
| AWS::CDK::Metadata | 3 |
| AWS::CloudFormation::CustomResource | 1 |
| AWS::DynamoDB::GlobalTable | 1 |
| AWS::DynamoDB::Table | 2 |
| AWS::IAM::Role | 3 |
| AWS::Lambda::Function | 15 |
| AWS::Lambda::Permission | 1 |
| AWS::S3::Bucket | 1 |
| AWS::SQS::Queue | 2 |
| AWS::StepFunctions::StateMachine | 4 |
| Custom::LegacyProvisioning | 1 |
| Custom::S3BucketNotifications | 1 |
| Custom::SeedCatalog | 1 |
| Custom::WarmCache | 1 |

## Allowed connections

| Description | Protocol | Ports | Source | Destination |
|---|---|---|---|---|
