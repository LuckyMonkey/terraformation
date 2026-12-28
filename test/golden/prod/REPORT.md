# Terraformation report

| Stack | Logical id | Type | Outcome | Into / reason |
|---|---|---|---|---|
| task-board-prod-AsynchronousLambdaFunctionsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoCustomMessageEA3E0410 | AWS::Lambda::Function | mapped | Lambda workload cognito-custom-message |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoCustomMessageLogGroupB4DD6DD7 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoCustomMessageServiceRoleA02AAEEC | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTrigger4D3D4648 | AWS::Lambda::Function | mapped | Lambda workload cognito-post-confirmation-trigger |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerLogGroupF7D72C65 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerServiceRole24A55050 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPostConfirmationTriggerServiceRoleDefaultPolicy2E394FBD | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTrigger3EC0646B | AWS::Lambda::Function | mapped | Lambda workload cognito-pre-sign-up-trigger |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTriggerLogGroup564BD156 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreSignUpTriggerServiceRole9866AE7B | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreTokenGeneration2C2A7838 | AWS::Lambda::Function | mapped | Lambda workload cognito-pre-token-generation |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreTokenGenerationLogGroupC3E5E6CD | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | CognitoPreTokenGenerationServiceRole7AD682DE | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | InvocationTestStepC053A73A | AWS::Lambda::Function | mapped | Lambda workload invocation-test-step |
| task-board-prod-AsynchronousLambdaFunctionsStack | InvocationTestStepLogGroup98E3D3B1 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-AsynchronousLambdaFunctionsStack | InvocationTestStepServiceRole0968F6B1 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-CognitoStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-CognitoStack | UserPool6BA7E5F2 | AWS::Cognito::UserPool | mapped | keyclognito configuration |
| task-board-prod-CognitoStack | UserPoolClient2F5918F7 | AWS::Cognito::UserPoolClient | mapped | keyclognito configuration |
| task-board-prod-CognitoStack | UserPoolCustomMessageCognitoF0A0255B | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-CognitoStack | UserPoolPostConfirmationCognito0E6001F8 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-CognitoStack | UserPoolPreSignUpCognito3AFF8F1F | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-CognitoStack | UserPoolPreTokenGenerationCognito84D0CADA | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-CognitoStack | UserPoolUserPoolDomain9F01E991 | AWS::Cognito::UserPoolDomain | mapped | keyclognito configuration |
| task-board-prod-CustomResourceLambdaFunctionsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-CustomResourceLambdaFunctionsStack | StackHookExampleD83D6088 | AWS::Lambda::Function | mapped | Lambda workload stack-hook-example |
| task-board-prod-CustomResourceLambdaFunctionsStack | StackHookExampleLogGroup67E96FC4 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-CustomResourceLambdaFunctionsStack | StackHookExampleServiceRole595C0381 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-EcsTasksStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-EcsTasksStack | DbMigrate5AD6F72D | AWS::ECS::TaskDefinition | mapped | ECS workload(s) from db-migrate; containers without EntryPoint use the image entrypoint |
| task-board-prod-EcsTasksStack | DbMigrateExecutionRole6FB19874 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-EcsTasksStack | DbMigrateExecutionRoleDefaultPolicy5B37F5D9 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-EcsTasksStack | DbMigrateMainLogGroupB1586944 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-EcsTasksStack | DbMigrateTaskRoleD4761A02 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-EcsTasksStack | DbMigrateTaskRoleDefaultPolicyC8ABB658 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-EcsTasksStack | EcsTasksCluster54AF56DF | AWS::ECS::Cluster | folded | ECS task workloads |
| task-board-prod-EcsTasksStack | InvocationTestTaskExecutionRole9533D4D7 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-EcsTasksStack | InvocationTestTaskExecutionRoleDefaultPolicy08E7E533 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-EcsTasksStack | InvocationTestTaskF562C16D | AWS::ECS::TaskDefinition | mapped | ECS workload(s) from invocation-test-task; containers without EntryPoint use the image entrypoint |
| task-board-prod-EcsTasksStack | InvocationTestTaskMainLogGroup400DC8DB | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-EcsTasksStack | InvocationTestTaskTaskRole7DD24666 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-EcsTasksStack | TaskSecurityGroup2D2EA438 | AWS::EC2::SecurityGroup | folded | network note |
| task-board-prod-FrontendWebsiteS3Stack | AgentOriginRequestPolicy | AWS::CloudFront::OriginRequestPolicy | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | AgentRouteFunction | AWS::CloudFront::Function | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-FrontendWebsiteS3Stack | CustomS3AutoDeleteObjectsCustomResourceProviderHandler9D90184F | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-FrontendWebsiteS3Stack/FrontendWebsiteBucketAutoDeleteObjectsCustomResourceC3411C2F |
| task-board-prod-FrontendWebsiteS3Stack | CustomS3AutoDeleteObjectsCustomResourceProviderRole3B1BD092 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-FrontendWebsiteS3Stack | FrontendDistribution | AWS::CloudFront::Distribution | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | FrontendOriginAccessControl | AWS::CloudFront::OriginAccessControl | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | FrontendRoutingStore | AWS::CloudFront::KeyValueStore | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | FrontendSecurityHeadersPolicy | AWS::CloudFront::ResponseHeadersPolicy | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | FrontendWebsiteBucket00A62811 | AWS::S3::Bucket | mapped | storage volume frontend-website-bucket |
| task-board-prod-FrontendWebsiteS3Stack | FrontendWebsiteBucketAutoDeleteObjectsCustomResourceC3411C2F | Custom::S3AutoDeleteObjects | not-mapped | deploy-time hooks are phase 3 |
| task-board-prod-FrontendWebsiteS3Stack | FrontendWebsiteBucketPolicy17CD737E | AWS::S3::BucketPolicy | folded | S3 storage adapter |
| task-board-prod-FrontendWebsiteS3Stack | SpaRewriteFunction | AWS::CloudFront::Function | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-FrontendWebsiteS3Stack | StripApiPrefixFunction | AWS::CloudFront::Function | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingEntries12B6E75A | Custom::FrontendRouting | not-mapped | deploy-time hooks are phase 3 |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingHandlerAC36992B | AWS::Lambda::Function | mapped | Lambda workload frontend-routing-handler |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingHandlerLogs44FD5B3F | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingHandlerServiceRoleDefaultPolicyB6B20E90 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingHandlerServiceRoleE8F1D985 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingProviderframeworkonEvent84BB6005 | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-HttpApiGatewayStack/FrontendRoutingRoutingEntries12B6E75A |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingProviderframeworkonEventLogGroupFA9238DA | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingProviderframeworkonEventServiceRole10FED7F6 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | FrontendRoutingRoutingProviderframeworkonEventServiceRoleDefaultPolicyED52B84A | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiAccessLogs4B419BF6 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiANYoauthcallback083620D2 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYoauthcallbackOauthCallbackIntegration64C6A020 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYoauthcallbackOauthCallbackIntegrationPermissionA7706D00 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiANYrefresh60A0E16A | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYrefreshRefreshIntegrationF00DC85E | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYrefreshRefreshIntegrationPermissionA90F2A16 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsigninEE49BF48 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsigninSignInIntegrationCC7200D2 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsigninSignInIntegrationPermission83BE6541 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsignoutD36375B2 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsignoutSignOutIntegrationFBB94898 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiANYsignoutSignOutIntegrationPermission063A5238 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiDefaultStage3EEB07D6 | AWS::ApiGatewayV2::Stage | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiF5A9A8A7 | AWS::ApiGatewayV2::Api | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETdemoboard0E0E2E60 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETdemoboardDemoBoardIntegration0930E439 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETdemoboardDemoBoardIntegrationPermissionF5F7E6AE | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiGETgraphqlA96D3A25 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETgraphqlGraphqlIntegration044FDEF6 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETgraphqlGraphqlIntegrationPermissionDE11FAC1 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiGETverifysession18AC7B86 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETverifysessionVerifySessionIntegration6584478D | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiGETverifysessionVerifySessionIntegrationPermission30D6FC74 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiHttpUserPoolAuthorizer190154DB | AWS::ApiGatewayV2::Authorizer | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTdemoboard5EC2C0E8 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTdemoboardDemoBoardIntegrationPermissionA756C576 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTdemotasks74879A4F | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTdemotasksDemoTasksIntegrationDEF4901A | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTdemotasksDemoTasksIntegrationPermission0F5DD09D | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTexamplespythonBD1798A4 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTexamplespythonPythonExampleIntegrationAE9D22BF | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTexamplespythonPythonExampleIntegrationPermissionF3363C82 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTgraphql6E05BB7B | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTgraphqlGraphqlIntegrationPermissionE13CF1DC | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTmfaC9EEA7FF | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTmfaMfaIntegrationC3B2BA8D | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTmfaMfaIntegrationPermissionFECEDBE3 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTtestruntaskE14A4CB5 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTtestruntaskTestRunTaskIntegration15AE4B2E | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTtestruntaskTestRunTaskIntegrationPermission94F0E290 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTverifysessionE9A9C616 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-HttpApiGatewayStack | HttpApiPOSTverifysessionVerifySessionIntegrationPermission4E7252A7 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-NetworkStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-NetworkStack | CustomVpcRestrictDefaultSGCustomResourceProviderHandlerDC833E5E | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-NetworkStack/VpcRestrictDefaultSecurityGroupCustomResourceC73DA2BE |
| task-board-prod-NetworkStack | CustomVpcRestrictDefaultSGCustomResourceProviderRole26592FE0 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-NetworkStack | DatabaseClientsD3CE02C8 | AWS::EC2::SecurityGroup | folded | network note |
| task-board-prod-NetworkStack | Vpc8378EB38 | AWS::EC2::VPC | folded | network note |
| task-board-prod-NetworkStack | VpcDynamoDB6FB9CBF5 | AWS::EC2::VPCEndpoint | folded | network note |
| task-board-prod-NetworkStack | VpcEIGW61416F369 | AWS::EC2::EgressOnlyInternetGateway | folded | network note |
| task-board-prod-NetworkStack | VpcIGWD7BA715C | AWS::EC2::InternetGateway | folded | network note |
| task-board-prod-NetworkStack | Vpcipv6cidr40D3CB78 | AWS::EC2::VPCCidrBlock | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet1RouteTableAssociationD259E31A | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet1RouteTableE442650B | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet1SubnetE62B1B9B | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet2RouteTable334F9764 | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet2RouteTableAssociation25A4716F | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcisolatedSubnet2Subnet39217055 | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcLambdas1B19A557 | AWS::EC2::SecurityGroup | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet1DefaultRoute649DFCF6C | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet1RouteTable1979EACB | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet1RouteTableAssociationEEBD93CE | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet1SubnetCEAD3716 | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet2DefaultRoute67053E208 | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet2RouteTable4D0FFC8C | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet2RouteTableAssociationB691E645 | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcprivateSubnet2Subnet2DE7549C | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet1DefaultRoute6AA4A2F50 | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet1DefaultRouteB88F9E93 | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet1RouteTable15C15F8E | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet1RouteTableAssociation4E83B6E4 | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet1Subnet2BB74ED7 | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet2DefaultRoute671EE6EEE | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet2DefaultRoute732F0BEB | AWS::EC2::Route | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet2RouteTableAssociationCCE257FF | AWS::EC2::SubnetRouteTableAssociation | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet2RouteTableC5A6DF77 | AWS::EC2::RouteTable | folded | network note |
| task-board-prod-NetworkStack | VpcpublicSubnet2SubnetE34B022A | AWS::EC2::Subnet | folded | network note |
| task-board-prod-NetworkStack | VpcRestrictDefaultSecurityGroupCustomResourceC73DA2BE | Custom::VpcRestrictDefaultSG | not-mapped | deploy-time hooks are phase 3 |
| task-board-prod-NetworkStack | VpcS3A5408339 | AWS::EC2::VPCEndpoint | folded | network note |
| task-board-prod-NetworkStack | VpcVPCGWBF912B6E | AWS::EC2::VPCGatewayAttachment | folded | network note |
| task-board-prod-PermissionAttachmentsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-PermissionAttachmentsStack | Principal223e71b8e7cea944eb09FrameworkAccess223e71b8e7cea944eb09EF30D728 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-RdsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginD6767A56 | Custom::DatabaseLogin | not-mapped | deploy-time hooks are phase 3 |
| task-board-prod-RdsStack | FrameworkDatabaseLoginHandler79A7CA4A | AWS::Lambda::Function | mapped | Lambda workload framework-database-login-handler |
| task-board-prod-RdsStack | FrameworkDatabaseLoginHandlerLogGroup4DCDD766 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginHandlerServiceRoleDefaultPolicyD2E11BEF | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginHandlerServiceRoleE9D61A19 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginProviderframeworkonEventEC3173DC | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-RdsStack/FrameworkDatabaseLoginD6767A56 |
| task-board-prod-RdsStack | FrameworkDatabaseLoginProviderframeworkonEventLogGroupED132B56 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginProviderframeworkonEventServiceRoleC67CBC6A | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-RdsStack | FrameworkDatabaseLoginProviderframeworkonEventServiceRoleDefaultPolicyD70E651A | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-RdsStack | PostgresDatabase0A8A7373 | AWS::RDS::DBInstance | mapped | Postgres workload postgres-database |
| task-board-prod-RdsStack | PostgresDatabaseSecretAttachment25D11930 | AWS::SecretsManager::SecretTargetAttachment | folded | generated Kubernetes Secret for RDS workload |
| task-board-prod-RdsStack | PostgresDatabaseSecurityGroup29446EF6 | AWS::EC2::SecurityGroup | folded | network note |
| task-board-prod-RdsStack | PostgresDatabaseSecurityGroupfromtaskboardprodNetworkStackDatabaseClients6622C421IndirectPortD5F2A303 | AWS::EC2::SecurityGroupIngress | folded | network note; allowed connection |
| task-board-prod-RdsStack | PostgresDatabaseSubnetGroup088D03C7 | AWS::RDS::DBSubnetGroup | folded | Postgres workload |
| task-board-prod-RdsStack | taskboardprodRdsStackPostgresDatabaseSecretA94BFB533fdaad7efa858a3daf9490cf0a702aeb | AWS::SecretsManager::Secret | folded | generated Kubernetes Secret for RDS workload |
| task-board-prod-SynchronousLambdaFunctionsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoBoardCE6234CC | AWS::Lambda::Function | mapped | Lambda workload demo-board |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoBoardLogGroupF19D1086 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoBoardServiceRoleC8476BBD | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoBoardServiceRoleDefaultPolicy7ACF0E8C | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoTasksD0ABC419 | AWS::Lambda::Function | mapped | Lambda workload demo-tasks |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoTasksLogGroupF1CE8037 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoTasksServiceRoleB8E3C1B8 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | DemoTasksServiceRoleDefaultPolicy452C10F7 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | GraphQLApi6F81E747 | AWS::Lambda::Function | mapped | Lambda workload graph-ql-api |
| task-board-prod-SynchronousLambdaFunctionsStack | GraphQLApiLogGroup34097FE4 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | GraphQLApiServiceRole36610713 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | GraphQLApiServiceRoleDefaultPolicy90ADA7CC | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | Mfa7969233B | AWS::Lambda::Function | mapped | Lambda workload mfa |
| task-board-prod-SynchronousLambdaFunctionsStack | MfaLogGroupCFD0F199 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | MfaServiceRole876CBB9D | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | MfaServiceRoleDefaultPolicy23DA5686 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | OAuthCallbackFB8A256B | AWS::Lambda::Function | mapped | Lambda workload o-auth-callback |
| task-board-prod-SynchronousLambdaFunctionsStack | OAuthCallbackLogGroupCFE686A4 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | OAuthCallbackServiceRole52AEA1FB | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | OAuthCallbackServiceRoleDefaultPolicy1943554A | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | PythonExample38E5DE1B | AWS::Lambda::Function | mapped | Lambda workload python-example |
| task-board-prod-SynchronousLambdaFunctionsStack | PythonExampleLogGroup95288CC5 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | PythonExampleServiceRoleA1518414 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | Refresh684FB233 | AWS::Lambda::Function | mapped | Lambda workload refresh |
| task-board-prod-SynchronousLambdaFunctionsStack | RefreshLogGroup7A347EDF | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | RefreshServiceRoleDBEA0331 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | SignIn1BF1EF28 | AWS::Lambda::Function | mapped | Lambda workload sign-in |
| task-board-prod-SynchronousLambdaFunctionsStack | SignInLogGroupBBCA4EEA | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | SignInServiceRoleD18D92A2 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | SignOutFA8625B9 | AWS::Lambda::Function | mapped | Lambda workload sign-out |
| task-board-prod-SynchronousLambdaFunctionsStack | SignOutLogGroup801A0565 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | SignOutServiceRole9809CE27 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | TestRunTaskB52BB026 | AWS::Lambda::Function | mapped | Lambda workload test-run-task |
| task-board-prod-SynchronousLambdaFunctionsStack | TestRunTaskLogGroupD1D1F0C3 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | TestRunTaskServiceRole0BF50693 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | TestRunTaskServiceRoleDefaultPolicy9C10BDE2 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | VerifySessionB9D9A221 | AWS::Lambda::Function | mapped | Lambda workload verify-session |
| task-board-prod-SynchronousLambdaFunctionsStack | VerifySessionLogGroup1BE7B559 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-SynchronousLambdaFunctionsStack | VerifySessionServiceRole5F44621F | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | CustomActionRouteResponse | AWS::ApiGatewayV2::RouteResponse | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | DefaultRouteResponse | AWS::ApiGatewayV2::RouteResponse | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIA7752B07 | AWS::ApiGatewayV2::Api | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIconnectRoute7AC38BDE | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIconnectRouteConnectIntegration3087C5AA | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIconnectRouteConnectIntegrationPermission60879DF1 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIcustomActionRoute48DADEEE | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIcustomActionRouteCustomActionIntegration4C786E1C | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIcustomActionRouteCustomActionIntegrationPermissionEDEB7745 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdefaultRoute0F1EDCD6 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdefaultRouteDefaultIntegration9746A8D1 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdefaultRouteDefaultIntegrationPermissionD988F133 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdisconnectRouteB7E80AC0 | AWS::ApiGatewayV2::Route | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdisconnectRouteDisconnectIntegration252AFEF2 | AWS::ApiGatewayV2::Integration | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIdisconnectRouteDisconnectIntegrationPermission716A1E87 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | MyWebSocketAPItaskboardprodWebSocketApiStackMyWebSocketAPIWebSocketLambdaAuthorizer6870DF87PermissionE5C8EC70 | AWS::Lambda::Permission | folded | workload or platform target |
| task-board-prod-WebSocketApiStack | MyWebSocketAPIWebSocketLambdaAuthorizerF8C05E65 | AWS::ApiGatewayV2::Authorizer | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketApiStack | ProdStage6F7F36FB | AWS::ApiGatewayV2::Stage | not-mapped | router/static site mapping is phase 2 |
| task-board-prod-WebSocketLambdaFunctionsStack | AuthorizerFunctionB4DBAA43 | AWS::Lambda::Function | mapped | Lambda workload authorizer-function |
| task-board-prod-WebSocketLambdaFunctionsStack | AuthorizerFunctionLogGroupB47801AB | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | AuthorizerFunctionServiceRole5B2A061B | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | ConnectRouteFunctionE744A588 | AWS::Lambda::Function | mapped | Lambda workload connect-route-function |
| task-board-prod-WebSocketLambdaFunctionsStack | ConnectRouteFunctionLogGroupD0F294D9 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | ConnectRouteFunctionServiceRole34420E5D | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | CustomActionRouteFunction14EE123A | AWS::Lambda::Function | mapped | Lambda workload custom-action-route-function |
| task-board-prod-WebSocketLambdaFunctionsStack | CustomActionRouteFunctionLogGroup0E7622DD | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | CustomActionRouteFunctionServiceRole18B296B7 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | DefaultRouteFunction2819BF13 | AWS::Lambda::Function | mapped | Lambda workload default-route-function |
| task-board-prod-WebSocketLambdaFunctionsStack | DefaultRouteFunctionLogGroup3A3C3076 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | DefaultRouteFunctionServiceRoleD8C8C309 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | DisconnectRouteFunctionD344F692 | AWS::Lambda::Function | mapped | Lambda workload disconnect-route-function |
| task-board-prod-WebSocketLambdaFunctionsStack | DisconnectRouteFunctionLogGroup7549D399 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WebSocketLambdaFunctionsStack | DisconnectRouteFunctionServiceRole60F39AA5 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreGatewaysExampleAgent9A33C57F | AWS::BedrockAgentCore::Gateway | not-mapped | AWS-only service has no phase 1 mapping |
| task-board-prod-WorkflowsStack | AgentCoreGatewaysExampleAgentServiceRole69F262F8 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreGatewaysExampleAgentServiceRoleDefaultPolicyEDC906C4 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreGatewaysExampleAgentTargetaddnumbers2D4915AC | AWS::BedrockAgentCore::GatewayTarget | not-mapped | AWS-only service has no phase 1 mapping |
| task-board-prod-WorkflowsStack | AgentCoreGatewaysExampleAgentTargetmultiplynumbersCE58C6E2 | AWS::BedrockAgentCore::GatewayTarget | not-mapped | AWS-only service has no phase 1 mapping |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataCompletion3A903611 | AWS::Lambda::Function | mapped | Lambda workload agent-core-runtime-metadata-completion |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataCompletionLogGroupA6827A29 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataCompletionServiceRole8E2E54BA | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataCompletionServiceRoleDefaultPolicy72A83AC0 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataHandler35EE6B2E | AWS::Lambda::Function | mapped | Lambda workload agent-core-runtime-metadata-handler |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataHandlerLogGroupD260737E | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataHandlerServiceRoleAA7644CD | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataHandlerServiceRoleDefaultPolicyC45FECB2 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkisComplete9861A142 | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-WorkflowsStack/AgentCoreRuntimeMetadataRuntimesExampleAgentC6C12D5F |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkisCompleteLogGroup113887C0 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkisCompleteServiceRole6274E47B | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkisCompleteServiceRoleDefaultPolicy0C1B7442 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonEventD802ABFA | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-WorkflowsStack/AgentCoreRuntimeMetadataRuntimesExampleAgentC6C12D5F |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonEventLogGroup40B59CDF | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonEventServiceRole19CE5AA2 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonEventServiceRoleDefaultPolicyCA34B1D1 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonTimeout80FABEDD | AWS::Lambda::Function | folded | custom resource handler; into task-board-prod-WorkflowsStack/AgentCoreRuntimeMetadataRuntimesExampleAgentC6C12D5F |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonTimeoutLogGroupB8A5A43D | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonTimeoutServiceRoleB68263E5 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderframeworkonTimeoutServiceRoleDefaultPolicyF53ADE31 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderwaiterstatemachine300B21AC | AWS::StepFunctions::StateMachine | not-mapped | state-machine runner is phase 3 |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderwaiterstatemachineRoleD2CFE372 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataProviderwaiterstatemachineRoleDefaultPolicy6A7F7F07 | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimeMetadataRuntimesExampleAgentC6C12D5F | AWS::CloudFormation::CustomResource | not-mapped | deploy-time hooks are phase 3 |
| task-board-prod-WorkflowsStack | AgentCoreRuntimesExampleAgentE0FC9998 | AWS::BedrockAgentCore::Runtime | not-mapped | AWS-only service has no phase 1 mapping |
| task-board-prod-WorkflowsStack | AgentCoreRuntimesExampleAgentExecutionRole2F719936 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreRuntimesExampleAgentExecutionRoleDefaultPolicy43910A0E | AWS::IAM::Policy | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreToolsAddNumbersE367698F | AWS::Lambda::Function | mapped | Lambda workload agent-core-tools-add-numbers |
| task-board-prod-WorkflowsStack | AgentCoreToolsAddNumbersLogGroup667F1C50 | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreToolsAddNumbersServiceRole3973FAF5 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreToolsMultiplyNumbers483B0242 | AWS::Lambda::Function | mapped | Lambda workload agent-core-tools-multiply-numbers |
| task-board-prod-WorkflowsStack | AgentCoreToolsMultiplyNumbersLogGroup3EB87BDE | AWS::Logs::LogGroup | folded | workload or platform target |
| task-board-prod-WorkflowsStack | AgentCoreToolsMultiplyNumbersServiceRoleB7443356 | AWS::IAM::Role | folded | workload or platform target |
| task-board-prod-WorkflowsStack | CDKMetadata | AWS::CDK::Metadata | folded | workload or platform target |

## Totals by outcome

| Outcome | Count |
|---|---|
| folded | 185 |
| mapped | 35 |
| not-mapped | 59 |

## Totals by type

| Type | Count |
|---|---|
| AWS::ApiGatewayV2::Api | 2 |
| AWS::ApiGatewayV2::Authorizer | 2 |
| AWS::ApiGatewayV2::Integration | 15 |
| AWS::ApiGatewayV2::Route | 18 |
| AWS::ApiGatewayV2::RouteResponse | 2 |
| AWS::ApiGatewayV2::Stage | 2 |
| AWS::BedrockAgentCore::Gateway | 1 |
| AWS::BedrockAgentCore::GatewayTarget | 2 |
| AWS::BedrockAgentCore::Runtime | 1 |
| AWS::CDK::Metadata | 13 |
| AWS::CloudFormation::CustomResource | 1 |
| AWS::CloudFront::Distribution | 1 |
| AWS::CloudFront::Function | 3 |
| AWS::CloudFront::KeyValueStore | 1 |
| AWS::CloudFront::OriginAccessControl | 1 |
| AWS::CloudFront::OriginRequestPolicy | 1 |
| AWS::CloudFront::ResponseHeadersPolicy | 1 |
| AWS::Cognito::UserPool | 1 |
| AWS::Cognito::UserPoolClient | 1 |
| AWS::Cognito::UserPoolDomain | 1 |
| AWS::EC2::EgressOnlyInternetGateway | 1 |
| AWS::EC2::InternetGateway | 1 |
| AWS::EC2::Route | 6 |
| AWS::EC2::RouteTable | 6 |
| AWS::EC2::SecurityGroup | 4 |
| AWS::EC2::SecurityGroupIngress | 1 |
| AWS::EC2::Subnet | 6 |
| AWS::EC2::SubnetRouteTableAssociation | 6 |
| AWS::EC2::VPC | 1 |
| AWS::EC2::VPCCidrBlock | 1 |
| AWS::EC2::VPCEndpoint | 2 |
| AWS::EC2::VPCGatewayAttachment | 1 |
| AWS::ECS::Cluster | 1 |
| AWS::ECS::TaskDefinition | 2 |
| AWS::IAM::Policy | 23 |
| AWS::IAM::Role | 42 |
| AWS::Lambda::Function | 35 |
| AWS::Lambda::Permission | 23 |
| AWS::Logs::LogGroup | 36 |
| AWS::RDS::DBInstance | 1 |
| AWS::RDS::DBSubnetGroup | 1 |
| AWS::S3::Bucket | 1 |
| AWS::S3::BucketPolicy | 1 |
| AWS::SecretsManager::Secret | 1 |
| AWS::SecretsManager::SecretTargetAttachment | 1 |
| AWS::StepFunctions::StateMachine | 1 |
| Custom::DatabaseLogin | 1 |
| Custom::FrontendRouting | 1 |
| Custom::S3AutoDeleteObjects | 1 |
| Custom::VpcRestrictDefaultSG | 1 |

## Allowed connections

| Description | Protocol | Ports | Source | Destination |
|---|---|---|---|---|
| database: true | tcp | ${tfm:task-board-prod-RdsStack/PostgresDatabase0A8A7373.Endpoint.Port}-${tfm:task-board-prod-RdsStack/PostgresDatabase0A8A7373.Endpoint.Port} | ${tfm:task-board-prod-NetworkStack/DatabaseClientsD3CE02C8.GroupId} | ${tfm:task-board-prod-RdsStack/PostgresDatabaseSecurityGroup29446EF6.GroupId} |
