import type { z } from 'zod';
import type {
  AlbSchema,
  APIGatewayEventRequestContextSchema,
  APIGatewayProxyEventSchema,
  APIGatewayProxyEventV2Schema,
  APIGatewayProxyWebsocketEventSchema,
  APIGatewayRequestAuthorizerEventSchema,
  APIGatewayRequestAuthorizerEventV2Schema,
  APIGatewayTokenAuthorizerEventSchema,
  APIGatewayWebSocketConnectEventSchema,
  APIGatewayWebSocketDisconnectEventSchema,
  APIGatewayWebSocketMessageEventSchema,
  AppSyncBatchResolverSchema,
  AppSyncEventsPublishSchema,
  AppSyncEventsSubscribeSchema,
  AppSyncResolverSchema,
  CloudFormationCustomResourceCreateSchema,
  CloudFormationCustomResourceDeleteSchema,
  CloudFormationCustomResourceUpdateSchema,
  CloudWatchLogEventSchema,
  CloudWatchLogsDecodeSchema,
  CloudWatchLogsSchema,
  ConnectOutboundCampaignsCustomerProfileSchema,
  ConnectOutboundCampaignsSchema,
  DynamoDBStreamRecord as DynamoDBStreamRecordSchema,
  DynamoDBStreamSchema,
  DynamoDBStreamToKinesisRecord,
  EcsTaskStateChangeDetailSchema,
  EcsTaskStateChangeSchema,
  EventBridgeSchema,
  EventBridgeWithMetadataRecordSchema,
  EventBridgeWithMetadataSchema,
  EventBridgeWithMetadataSystemMetadataSchema,
  KafkaMskEventSchema,
  KafkaRecordSchema,
  KafkaSelfManagedEventSchema,
  KinesisDataStreamRecord,
  KinesisDataStreamSchema,
  KinesisDynamoDBStreamSchema,
  KinesisFirehoseRecordSchema,
  KinesisFirehoseSchema,
  KinesisFirehoseSqsRecordSchema,
  KinesisFirehoseSqsSchema,
  LambdaFunctionUrlSchema,
  S3EventNotificationEventBridgeSchema,
  S3ObjectLambdaEventSchema,
  S3Schema,
  S3SqsEventNotificationSchema,
  SesRecordSchema,
  SesSchema,
  SnsNotificationSchema,
  SnsRecordSchema,
  SnsSchema,
  SnsSqsNotificationSchema,
  SqsRecordSchema,
  SqsSchema,
  TransferFamilySchema,
  VpcLatticeSchema,
  VpcLatticeV2Schema,
} from '../schemas/index.js';

/**
 * Represents an Application Load Balancer event, inferred from {@link AlbSchema | `AlbSchema`}.
 */
type ALBEvent = z.infer<typeof AlbSchema>;

/**
 * Represents an API Gateway REST API event, inferred from {@link APIGatewayProxyEventSchema | `APIGatewayProxyEventSchema`}.
 */
type APIGatewayProxyEvent = z.infer<typeof APIGatewayProxyEventSchema>;

/**
 * Represents an API Gateway REST API `REQUEST` authorizer event, inferred from {@link APIGatewayRequestAuthorizerEventSchema | `APIGatewayRequestAuthorizerEventSchema`}.
 */
type APIGatewayRequestAuthorizerEvent = z.infer<
  typeof APIGatewayRequestAuthorizerEventSchema
>;

/**
 * Represents an API Gateway REST API `TOKEN` authorizer event, inferred from {@link APIGatewayTokenAuthorizerEventSchema | `APIGatewayTokenAuthorizerEventSchema`}.
 */
type APIGatewayTokenAuthorizerEvent = z.infer<
  typeof APIGatewayTokenAuthorizerEventSchema
>;

/**
 * Represents the `requestContext` of an API Gateway REST API event, inferred from {@link APIGatewayEventRequestContextSchema | `APIGatewayEventRequestContextSchema`}.
 */
type APIGatewayEventRequestContext = z.infer<
  typeof APIGatewayEventRequestContextSchema
>;

/**
 * Represents an API Gateway HTTP API event, inferred from {@link APIGatewayProxyEventV2Schema | `APIGatewayProxyEventV2Schema`}.
 */
type APIGatewayProxyEventV2 = z.infer<typeof APIGatewayProxyEventV2Schema>;

/**
 * @deprecated Use {@link APIGatewayWebSocketConnectEvent | `APIGatewayWebSocketConnectEvent`},
 * {@link APIGatewayWebSocketMessageEvent | `APIGatewayWebSocketMessageEvent`} or
 * {@link APIGatewayWebSocketDisconnectEvent | `APIGatewayWebSocketDisconnectEvent`} instead,
 * this type is deprecated and will be removed in the next major version.
 */
type APIGatewayProxyWebsocketEvent = z.infer<
  typeof APIGatewayProxyWebsocketEventSchema
>;

/**
 * Represents an API Gateway WebSocket API `CONNECT` event, inferred from {@link APIGatewayWebSocketConnectEventSchema | `APIGatewayWebSocketConnectEventSchema`}.
 */
type APIGatewayWebSocketConnectEvent = z.infer<
  typeof APIGatewayWebSocketConnectEventSchema
>;

/**
 * Represents an API Gateway WebSocket API `MESSAGE` event, inferred from {@link APIGatewayWebSocketMessageEventSchema | `APIGatewayWebSocketMessageEventSchema`}.
 */
type APIGatewayWebSocketMessageEvent = z.infer<
  typeof APIGatewayWebSocketMessageEventSchema
>;

/**
 * Represents an API Gateway WebSocket API `DISCONNECT` event, inferred from {@link APIGatewayWebSocketDisconnectEventSchema | `APIGatewayWebSocketDisconnectEventSchema`}.
 */
type APIGatewayWebSocketDisconnectEvent = z.infer<
  typeof APIGatewayWebSocketDisconnectEventSchema
>;

/**
 * Represents an API Gateway HTTP API authorizer event, inferred from {@link APIGatewayRequestAuthorizerEventV2Schema | `APIGatewayRequestAuthorizerEventV2Schema`}.
 */
type APIGatewayRequestAuthorizerEventV2 = z.infer<
  typeof APIGatewayRequestAuthorizerEventV2Schema
>;

/**
 * Represents an AppSync resolver event, inferred from {@link AppSyncResolverSchema | `AppSyncResolverSchema`}.
 */
type AppSyncResolverEvent = z.infer<typeof AppSyncResolverSchema>;

/**
 * Represents a batch AppSync resolver event, inferred from {@link AppSyncBatchResolverSchema | `AppSyncBatchResolverSchema`}.
 */
type AppSyncBatchResolverEvent = z.infer<typeof AppSyncBatchResolverSchema>;

/**
 * Represents an AppSync Events publish event, inferred from {@link AppSyncEventsPublishSchema | `AppSyncEventsPublishSchema`}.
 */
type AppSyncEventsPublishEvent = z.infer<typeof AppSyncEventsPublishSchema>;

/**
 * Represents an AppSync Events subscribe event, inferred from {@link AppSyncEventsSubscribeSchema | `AppSyncEventsSubscribeSchema`}.
 */
type AppSyncEventsSubscribeEvent = z.infer<typeof AppSyncEventsSubscribeSchema>;

/**
 * Represents a log event inside the decompressed data of a CloudWatch Logs event, inferred from {@link CloudWatchLogEventSchema | `CloudWatchLogEventSchema`}.
 */
type CloudWatchLogEvent = z.infer<typeof CloudWatchLogEventSchema>;

/**
 * Represents the decompressed data of a CloudWatch Logs event, inferred from {@link CloudWatchLogsDecodeSchema | `CloudWatchLogsDecodeSchema`}.
 */
type CloudWatchLogsDecode = z.infer<typeof CloudWatchLogsDecodeSchema>;

/**
 * Represents a CloudFormation custom resource `Create` event, inferred from {@link CloudFormationCustomResourceCreateSchema | `CloudFormationCustomResourceCreateSchema`}.
 */
type CloudFormationCustomResourceCreateEvent = z.infer<
  typeof CloudFormationCustomResourceCreateSchema
>;

/**
 * Represents a CloudFormation custom resource `Delete` event, inferred from {@link CloudFormationCustomResourceDeleteSchema | `CloudFormationCustomResourceDeleteSchema`}.
 */
type CloudFormationCustomResourceDeleteEvent = z.infer<
  typeof CloudFormationCustomResourceDeleteSchema
>;

/**
 * Represents a CloudFormation custom resource `Update` event, inferred from {@link CloudFormationCustomResourceUpdateSchema | `CloudFormationCustomResourceUpdateSchema`}.
 */
type CloudFormationCustomResourceUpdateEvent = z.infer<
  typeof CloudFormationCustomResourceUpdateSchema
>;

/**
 * Represents a CloudWatch Logs event, with its data decompressed, inferred from {@link CloudWatchLogsSchema | `CloudWatchLogsSchema`}.
 */
type CloudWatchLogsEvent = z.infer<typeof CloudWatchLogsSchema>;

/**
 * Represents a customer profile in an Amazon Connect Outbound Campaigns event, inferred from {@link ConnectOutboundCampaignsCustomerProfileSchema | `ConnectOutboundCampaignsCustomerProfileSchema`}.
 */
type ConnectOutboundCampaignsCustomerProfile = z.infer<
  typeof ConnectOutboundCampaignsCustomerProfileSchema
>;

/**
 * Represents an Amazon Connect Outbound Campaigns custom action event, inferred from {@link ConnectOutboundCampaignsSchema | `ConnectOutboundCampaignsSchema`}.
 */
type ConnectOutboundCampaignsEvent = z.infer<
  typeof ConnectOutboundCampaignsSchema
>;

/**
 * Represents an Amazon DynamoDB Stream event, inferred from {@link DynamoDBStreamSchema | `DynamoDBStreamSchema`}.
 */
type DynamoDBStreamEvent = z.infer<typeof DynamoDBStreamSchema>;

/**
 * Represents a record inside an Amazon DynamoDB Stream event.
 */
type DynamoDBStreamRecord = z.infer<typeof DynamoDBStreamRecordSchema>;

/**
 * Represents a DynamoDB Stream record sent to an Amazon Kinesis Stream, inferred from {@link DynamoDBStreamToKinesisRecord | `DynamoDBStreamToKinesisRecord`}.
 */
type DynamoDBStreamToKinesisRecordEvent = z.infer<
  typeof DynamoDBStreamToKinesisRecord
>;

/**
 * Represents the `detail` of an ECS task state change event, inferred from {@link EcsTaskStateChangeDetailSchema | `EcsTaskStateChangeDetailSchema`}.
 */
type EcsTaskStateChangeDetail = z.infer<typeof EcsTaskStateChangeDetailSchema>;

/**
 * Represents an ECS task state change event, inferred from {@link EcsTaskStateChangeSchema | `EcsTaskStateChangeSchema`}.
 */
type EcsTaskStateChangeEvent = z.infer<typeof EcsTaskStateChangeSchema>;

/**
 * Represents an EventBridge event, inferred from {@link EventBridgeSchema | `EventBridgeSchema`}.
 */
type EventBridgeEvent = z.infer<typeof EventBridgeSchema>;

/** Represents the system metadata of a WITH_METADATA delivery. */
type EventBridgeWithMetadataSystemMetadata = z.infer<
  typeof EventBridgeWithMetadataSystemMetadataSchema
>;

/** Represents one WITH_METADATA record containing a standard EventBridge event. */
type EventBridgeWithMetadataRecord = z.infer<
  typeof EventBridgeWithMetadataRecordSchema
>;

/** Represents a nonempty batch of WITH_METADATA records. */
type EventBridgeWithMetadataEvent = z.infer<
  typeof EventBridgeWithMetadataSchema
>;

/**
 * Represents a Kafka event from a self-managed cluster, inferred from {@link KafkaSelfManagedEventSchema | `KafkaSelfManagedEventSchema`}.
 */
type KafkaSelfManagedEvent = z.infer<typeof KafkaSelfManagedEventSchema>;

/**
 * Represents a record inside a Kafka event, inferred from {@link KafkaRecordSchema | `KafkaRecordSchema`}.
 */
type KafkaRecord = z.infer<typeof KafkaRecordSchema>;

/**
 * Represents a Kafka event from Amazon MSK, inferred from {@link KafkaMskEventSchema | `KafkaMskEventSchema`}.
 */
type KafkaMskEvent = z.infer<typeof KafkaMskEventSchema>;

/**
 * Represents a Kinesis Data Stream event, inferred from {@link KinesisDataStreamSchema | `KinesisDataStreamSchema`}.
 */
type KinesisDataStreamEvent = z.infer<typeof KinesisDataStreamSchema>;

/**
 * Represents a Kinesis Data Stream event carrying DynamoDB Stream records, inferred from {@link KinesisDynamoDBStreamSchema | `KinesisDynamoDBStreamSchema`}.
 */
type KinesisDynamoDBStreamEvent = z.infer<typeof KinesisDynamoDBStreamSchema>;

/**
 * Represents a record inside a Kinesis Data Stream event, inferred from {@link KinesisDataStreamRecord | `KinesisDataStreamRecord`}.
 */
type KinesisDataStreamRecordEvent = z.infer<typeof KinesisDataStreamRecord>;

/**
 * Represents a Data Firehose event, inferred from {@link KinesisFirehoseSchema | `KinesisFirehoseSchema`}.
 */
type KinesisFireHoseEvent = z.infer<typeof KinesisFirehoseSchema>;

/**
 * Represents a record inside a Data Firehose event, inferred from {@link KinesisFirehoseRecordSchema | `KinesisFirehoseRecordSchema`}.
 */
type KinesisFirehoseRecord = z.infer<typeof KinesisFirehoseRecordSchema>;

/**
 * Represents a Data Firehose event carrying SQS records, inferred from {@link KinesisFirehoseSqsSchema | `KinesisFirehoseSqsSchema`}.
 */
type KinesisFireHoseSqsEvent = z.infer<typeof KinesisFirehoseSqsSchema>;

/**
 * Represents a record inside a Data Firehose event carrying SQS records, inferred from {@link KinesisFirehoseSqsRecordSchema | `KinesisFirehoseSqsRecordSchema`}.
 */
type KinesisFirehoseSqsRecord = z.infer<typeof KinesisFirehoseSqsRecordSchema>;

/**
 * Represents a Lambda function URL event, inferred from {@link LambdaFunctionUrlSchema | `LambdaFunctionUrlSchema`}.
 */
type LambdaFunctionUrlEvent = z.infer<typeof LambdaFunctionUrlSchema>;

/**
 * Represents an S3 event notification, inferred from {@link S3Schema | `S3Schema`}.
 */
type S3Event = z.infer<typeof S3Schema>;

/**
 * Represents an S3 event notification sent through EventBridge, inferred from {@link S3EventNotificationEventBridgeSchema | `S3EventNotificationEventBridgeSchema`}.
 */
type S3EventNotificationEventBridge = z.infer<
  typeof S3EventNotificationEventBridgeSchema
>;

/**
 * Represents an SQS event carrying S3 event notifications, inferred from {@link S3SqsEventNotificationSchema | `S3SqsEventNotificationSchema`}.
 */
type S3SqsEventNotification = z.infer<typeof S3SqsEventNotificationSchema>;

/**
 * Represents an S3 Object Lambda event, inferred from {@link S3ObjectLambdaEventSchema | `S3ObjectLambdaEventSchema`}.
 */
type S3ObjectLambdaEvent = z.infer<typeof S3ObjectLambdaEventSchema>;

/**
 * Represents an SES event, inferred from {@link SesSchema | `SesSchema`}.
 */
type SesEvent = z.infer<typeof SesSchema>;

/**
 * Represents a record inside an SES event, inferred from {@link SesRecordSchema | `SesRecordSchema`}.
 */
type SesRecord = z.infer<typeof SesRecordSchema>;

/**
 * Represents an SNS event, inferred from {@link SnsSchema | `SnsSchema`}.
 */
type SnsEvent = z.infer<typeof SnsSchema>;

/**
 * Represents an SNS notification delivered through SQS, inferred from {@link SnsSqsNotificationSchema | `SnsSqsNotificationSchema`}.
 */
type SnsSqsNotification = z.infer<typeof SnsSqsNotificationSchema>;

/**
 * Represents the notification inside an SNS record, inferred from {@link SnsNotificationSchema | `SnsNotificationSchema`}.
 */
type SnsNotification = z.infer<typeof SnsNotificationSchema>;

/**
 * Represents a record inside an SNS event, inferred from {@link SnsRecordSchema | `SnsRecordSchema`}.
 */
type SnsRecord = z.infer<typeof SnsRecordSchema>;

/**
 * Represents an SQS event, inferred from {@link SqsSchema | `SqsSchema`}.
 */
type SqsEvent = z.infer<typeof SqsSchema>;

/**
 * Represents a record inside an SQS event, inferred from {@link SqsRecordSchema | `SqsRecordSchema`}.
 */
type SqsRecord = z.infer<typeof SqsRecordSchema>;

/**
 * Represents an AWS Transfer Family authorizer event, inferred from {@link TransferFamilySchema | `TransferFamilySchema`}.
 */
type TransferFamilyEvent = z.infer<typeof TransferFamilySchema>;

/**
 * Represents a VPC Lattice event, inferred from {@link VpcLatticeSchema | `VpcLatticeSchema`}.
 */
type VpcLatticeEvent = z.infer<typeof VpcLatticeSchema>;

/**
 * Represents a VPC Lattice event with payload format version 2.0, inferred from {@link VpcLatticeV2Schema | `VpcLatticeV2Schema`}.
 */
type VpcLatticeEventV2 = z.infer<typeof VpcLatticeV2Schema>;

export type {
  ALBEvent,
  APIGatewayEventRequestContext,
  APIGatewayProxyEvent,
  APIGatewayProxyEventV2,
  APIGatewayProxyWebsocketEvent,
  APIGatewayRequestAuthorizerEvent,
  APIGatewayRequestAuthorizerEventV2,
  APIGatewayTokenAuthorizerEvent,
  APIGatewayWebSocketConnectEvent,
  APIGatewayWebSocketDisconnectEvent,
  APIGatewayWebSocketMessageEvent,
  AppSyncBatchResolverEvent,
  AppSyncEventsPublishEvent,
  AppSyncEventsSubscribeEvent,
  AppSyncResolverEvent,
  CloudFormationCustomResourceCreateEvent,
  CloudFormationCustomResourceDeleteEvent,
  CloudFormationCustomResourceUpdateEvent,
  CloudWatchLogEvent,
  CloudWatchLogsDecode,
  CloudWatchLogsEvent,
  ConnectOutboundCampaignsCustomerProfile,
  ConnectOutboundCampaignsEvent,
  DynamoDBStreamEvent,
  DynamoDBStreamRecord,
  DynamoDBStreamToKinesisRecordEvent,
  EcsTaskStateChangeDetail,
  EcsTaskStateChangeEvent,
  EventBridgeEvent,
  EventBridgeWithMetadataEvent,
  EventBridgeWithMetadataRecord,
  EventBridgeWithMetadataSystemMetadata,
  KafkaMskEvent,
  KafkaRecord,
  KafkaSelfManagedEvent,
  KinesisDataStreamEvent,
  KinesisDataStreamRecordEvent,
  KinesisDynamoDBStreamEvent,
  KinesisFireHoseEvent,
  KinesisFireHoseSqsEvent,
  KinesisFirehoseRecord,
  KinesisFirehoseSqsRecord,
  LambdaFunctionUrlEvent,
  S3Event,
  S3EventNotificationEventBridge,
  S3ObjectLambdaEvent,
  S3SqsEventNotification,
  SesEvent,
  SesRecord,
  SnsEvent,
  SnsNotification,
  SnsRecord,
  SnsSqsNotification,
  SqsEvent,
  SqsRecord,
  TransferFamilyEvent,
  VpcLatticeEvent,
  VpcLatticeEventV2,
};
