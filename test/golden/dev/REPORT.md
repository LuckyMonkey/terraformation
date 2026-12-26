# Terraformation report

| Stack | Logical id | Type | Outcome | Into / reason |
|---|---|---|---|---|
| task-board-dev-AsynchronousLambdaFunctionsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoCustomMessageEA3E0410 | AWS::Lambda::Function | mapped | Lambda workload cognito-custom-message |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoCustomMessageLogGroupB4DD6DD7 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoCustomMessageServiceRoleA02AAEEC | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTrigger4D3D4648 | AWS::Lambda::Function | mapped | Lambda workload cognito-post-confirmation-trigger |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerLogGroupF7D72C65 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerServiceRole24A55050 | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerServiceRoleDefaultPolicy2E394FBD | AWS::IAM::Policy | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTrigger3EC0646B | AWS::Lambda::Function | mapped | Lambda workload cognito-pre-sign-up-trigger |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTriggerLogGroup564BD156 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTriggerServiceRole9866AE7B | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreTokenGeneration2C2A7838 | AWS::Lambda::Function | mapped | Lambda workload cognito-pre-token-generation |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreTokenGenerationLogGroupC3E5E6CD | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | CognitoPreTokenGenerationServiceRole7AD682DE | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | InvocationTestStepC053A73A | AWS::Lambda::Function | mapped | Lambda workload invocation-test-step |
| task-board-dev-AsynchronousLambdaFunctionsStack | InvocationTestStepLogGroup98E3D3B1 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-dev-AsynchronousLambdaFunctionsStack | InvocationTestStepServiceRole0968F6B1 | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-CognitoStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-dev-CognitoStack | UserPool6BA7E5F2 | AWS::Cognito::UserPool | mapped | keyclognito configuration |
| task-board-dev-CognitoStack | UserPoolClient2F5918F7 | AWS::Cognito::UserPoolClient | mapped | keyclognito configuration |
| task-board-dev-CognitoStack | UserPoolCustomMessageCognitoF0A0255B | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-dev-CognitoStack | UserPoolPostConfirmationCognito0E6001F8 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-dev-CognitoStack | UserPoolPreSignUpCognito3AFF8F1F | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-dev-CognitoStack | UserPoolPreTokenGenerationCognito84D0CADA | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-dev-CognitoStack | UserPoolUserPoolDomain9F01E991 | AWS::Cognito::UserPoolDomain | mapped | keyclognito configuration |
| task-board-dev-DevLambdaReplayStack | BucketNotificationsHandler050a0587b7544547bf325f094a3db8347ECC3691 | AWS::Lambda::Function | folded | custom resource handler; into task-board-dev-DevLambdaReplayStack/DevLambdaReplayBucketNotificationsA3126C92 |
| task-board-dev-DevLambdaReplayStack | BucketNotificationsHandler050a0587b7544547bf325f094a3db834RoleB6FB88EC | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-DevLambdaReplayStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-dev-DevLambdaReplayStack | CustomS3AutoDeleteObjectsCustomResourceProviderHandler9D90184F | AWS::Lambda::Function | folded | custom resource handler; into task-board-dev-DevLambdaReplayStack/DevLambdaReplayBucketAutoDeleteObjectsCustomResource44BB420B |
| task-board-dev-DevLambdaReplayStack | CustomS3AutoDeleteObjectsCustomResourceProviderRole3B1BD092 | AWS::IAM::Role | folded | workload or platform target |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayBucketAutoDeleteObjectsCustomResource44BB420B | Custom::S3AutoDeleteObjects | not-mapped | deploy-time hooks are phase 3 |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayBucketB5032F6F | AWS::S3::Bucket | mapped | storage volume dev-lambda-replay-bucket |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayBucketNotificationsA3126C92 | Custom::S3BucketNotifications | not-mapped | deploy-time hooks are phase 3 |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayBucketNotificationsHandlerPolicyA841486C | AWS::IAM::Policy | folded | workload or platform target |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayBucketPolicyA553270A | AWS::S3::BucketPolicy | folded | S3 storage adapter |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayDeadLetterQueueD687A55C | AWS::SQS::Queue | not-mapped | not supported in phase 1; phase 2 |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayDeadLetterQueuePolicy13AAF15C | AWS::SQS::QueuePolicy | not-mapped | not supported in phase 1; phase 2 |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayQueue864CD58E | AWS::SQS::Queue | not-mapped | not supported in phase 1; phase 2 |
| task-board-dev-DevLambdaReplayStack | DevLambdaReplayQueuePolicyDDD764F9 | AWS::SQS::QueuePolicy | not-mapped | not supported in phase 1; phase 2 |
| task-board-dev-PermissionAttachmentsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-dev-PermissionAttachmentsStack | Principal18295434e7e0530ab7e9FrameworkAccess18295434e7e0530ab7e9BEE93D4A | AWS::IAM::Policy | folded | workload or platform target |

## Totals by outcome

| Outcome | Count |
|---|---|
| folded | 26 |
| mapped | 9 |
| not-mapped | 6 |

## Totals by type

| Type | Count |
|---|---|
| AWS::CDK::Metadata | 4 |
| AWS::Cognito::UserPool | 1 |
| AWS::Cognito::UserPoolClient | 1 |
| AWS::Cognito::UserPoolDomain | 1 |
| AWS::IAM::Policy | 3 |
| AWS::IAM::Role | 7 |
| AWS::Lambda::Function | 7 |
| AWS::Lambda::Permission | 4 |
| AWS::Logs::LogGroup | 5 |
| AWS::S3::Bucket | 1 |
| AWS::S3::BucketPolicy | 1 |
| AWS::SQS::Queue | 2 |
| AWS::SQS::QueuePolicy | 2 |
| Custom::S3AutoDeleteObjects | 1 |
| Custom::S3BucketNotifications | 1 |

## Allowed connections

| Description | Protocol | Ports | Source | Destination |
|---|---|---|---|---|
