---
title: API reference
description: API reference for Powertools for AWS Lambda (TypeScript)
---

<!-- markdownlint-disable MD043 -->

This section describes the classes, functions, and types that each package exports. To learn how to use them, start with the [feature guides](../features/index.md).

| Package | Description |
| --- | --- |
| [Batch Processing](batch/processors.md) | Process records from SQS, Kinesis, and DynamoDB, and report the ones that fail |
| [Commons](commons/utilities.md) | Utilities and types shared by the other packages |
| [Data Masking](data-masking/data-masking.md) | Erase, encrypt, and decrypt sensitive data |
| [Event Handler](event-handler/http/router.md) | Route HTTP, AppSync, and Bedrock Agents events |
| [Feature Flags](feature-flags/feature-flags.md) | Evaluate feature flags with rules |
| [Idempotency](idempotency/idempotency.md) | Make functions safe to retry |
| [JMESPath](jmespath/search.md) | Extract data with JMESPath expressions |
| [Kafka](kafka/consumer.md) | Deserialize and process Kafka records |
| [Logger](logger/logger.md) | Write structured logs |
| [Metrics](metrics/metrics.md) | Create custom metrics |
| [Parameters](parameters/ssm.md) | Get parameters and secrets |
| [Parser](parser/parser.md) | Parse and validate events with schemas |
| [Signer](signer/sigv4.md) | Sign requests with SigV4 and SigV4a |
| [Tracer](tracer/tracer.md) | Trace functions with AWS X-Ray |
| [Validation](validation/validation.md) | Validate events and responses with JSON Schema |
