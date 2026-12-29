---
title: Batch Processing
description: Utility
---

The batch processing utility handles partial failures when processing batches from Amazon SQS, Amazon Kinesis Data Streams, and Amazon DynamoDB Streams.

```mermaid
--8<-- "examples/snippets/batch/diagrams/batch_processing.mermaid"
```

## Key features

* Reports batch item failures to reduce number of retries for a record upon errors
* Simple interface to process each batch record
* Build your own batch processor by extending primitives

## Background

When using SQS, Kinesis Data Streams, or DynamoDB Streams as a Lambda event source, your Lambda functions are triggered with a batch of messages.

If your function fails to process any message from the batch, the entire batch returns to your queue or stream. This same batch is then retried until either condition happens first: **a)** your Lambda function returns a successful response, **b)** record reaches maximum retry attempts, or **c)** when records expire.

```mermaid
--8<-- "examples/snippets/batch/diagrams/journey.mermaid"
```

This behavior changes when you enable the [ReportBatchItemFailures feature](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html#services-sqs-batchfailurereporting) in your Lambda function event source configuration:

* [**SQS queues**](#sqs-standard). Only messages reported as failure will return to the queue for a retry, while successful ones will be deleted.
* [**Kinesis data streams**](#kinesis-and-dynamodb-streams) and [**DynamoDB streams**](#kinesis-and-dynamodb-streams). Single reported failure will use its sequence number as the stream checkpoint. Multiple reported failures will use the lowest sequence number as the checkpoint.

<!-- HTML tags are required in admonition content thus increasing line length beyond our limits -->
<!-- markdownlint-disable MD013 -->
???+ warning "Warning: This utility lowers the chance of processing records more than once; it does not guarantee it"
    We recommend implementing processing logic in an [idempotent manner](./idempotency.md){target="_blank"} whenever possible.

    You can find more details on how Lambda works with either [SQS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html){target="_blank"}, [Kinesis](https://docs.aws.amazon.com/lambda/latest/dg/with-kinesis.html){target="_blank"}, or [DynamoDB](https://docs.aws.amazon.com/lambda/latest/dg/with-ddb.html){target="_blank"} in the AWS Documentation.

## Getting started

### Installation

Install the library in your project

```shell
npm i @aws-lambda-powertools/batch
```

For this feature to work, you need to **(1)** configure your Lambda function event source to use `ReportBatchItemFailures`, so that the response from the Batch Processing utility can inform the service which records failed to be processed.

Use your preferred deployment framework to set the correct configuration while this utility handles the correct response to be returned.

### Required resources

The remaining sections of the documentation will rely on these samples. For completeness, this demonstrates IAM permissions and Dead Letter Queue where batch records will be sent after 2 retries.

!!! note "You do not need any additional IAM permissions to use this utility, except for what each event source requires."

=== "SQS"

    ```yaml title="template.yaml" hl_lines="30-31"
    --8<-- "examples/snippets/batch/templates/sam/sqs.yaml"
    ```

=== "Kinesis Data Streams"

    ```yaml title="template.yaml" hl_lines="44-45"
    --8<-- "examples/snippets/batch/templates/sam/kinesis.yaml"
    ```

=== "DynamoDB Streams"

    ```yaml title="template.yaml" hl_lines="43-44"
    --8<-- "examples/snippets/batch/templates/sam/dynamodb.yaml"
    ```

### Processing messages from SQS

Processing batches from SQS works in three stages:

1. Instantiate **`BatchProcessor`** and choose **`EventType.SQS`** for the event type
2. Define your function to handle each batch record, and use the `SQSRecord` type annotation for autocompletion
3. Use **`processPartialResponse`** to kick off processing

!!! note
    By default, the batch processor will process messages in parallel, which does not guarantee the order of processing. If you need to process messages in order, set the [`processInParallel` option to `false`](#sequential-processing), or use [`SqsFifoPartialProcessor` for SQS FIFO queues](#fifo-queues).

!!! note
    If you're migrating from `BatchProcessorSync` to `BatchProcessor`, note that `processPartialResponse` is async and returns a promise. The synchronous processors have no way to await a record handler, so they throw `AsyncHandlerNotSupportedError` when the handler returns one.

=== "index.ts"

    ```typescript hl_lines="1-5 9 12 21-23"
    --8<--
     examples/snippets/batch/gettingStartedSQS.ts::11
     examples/snippets/batch/gettingStartedSQS.ts:13:21
     examples/snippets/batch/gettingStartedSQS.ts:23:25
    --8<--
    ```

    1.  **Step 1**. Creates a partial failure batch processor for SQS queues. See [partial failure mechanics for details](#partial-failure-mechanics)
    2.  **Step 2**. Defines a function to receive one record at a time from the batch
    3.  **Step 3**. Kicks off processing   

=== "Sample response"

    The second record failed to be processed, therefore the processor added its message ID in the response.

    ```json
    --8<-- "examples/snippets/batch/samples/sampleSQSResponse.json"
    ```

=== "Sample event"

    ```json
    --8<-- "examples/snippets/batch/samples/sampleSQSEvent.json"
    ```

#### FIFO queues

When using [SQS FIFO queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-fifo-queues.html){target="_blank"}, a batch may include messages from different group IDs.

By default, we will stop processing at the first failure and mark unprocessed messages as failed to preserve ordering. However, this behavior may not be optimal for customers who wish to proceed with processing messages from a different group ID.

Enable the `skipGroupOnError` option for seamless processing of messages from various group IDs. This setup ensures that messages from a failed group ID are sent back to SQS, enabling uninterrupted processing of messages from the subsequent group ID.

!!! note
    `SqsFifoPartialProcessor` is synchronous and throws `AsyncHandlerNotSupportedError` when the record handler returns a promise. Use `SqsFifoPartialProcessorAsync` together with `processPartialResponse` for asynchronous record handlers.

=== "index.ts"

    ```typescript hl_lines="1-4 8 20"
    --8<-- "examples/snippets/batch/gettingStartedSQSFifo.ts"
    ```

=== "with `skipGroupOnError`"

    ```typescript hl_lines="1-4 13 30"
    --8<-- "examples/snippets/batch/gettingStartedSQSFifoSkipGroupOnError.ts"
    ```

### Processing messages from Kinesis

Processing batches from Kinesis works in three stages:

1. Instantiate **`BatchProcessor`** and choose **`EventType.KinesisDataStreams`** for the event type
2. Define your function to handle each batch record, and use the `KinesisStreamRecord` type annotation for autocompletion
3. Use **`processPartialResponse`** to kick off processing

=== "index.ts"

    ```typescript hl_lines="1-5 9 12 20-22"
    --8<-- "examples/snippets/batch/gettingStartedKinesis.ts"
    ```

    1.  Creates a partial failure batch processor for Kinesis Data Streams. See [partial failure mechanics for details](#partial-failure-mechanics)

=== "Sample response"

    The second record failed to be processed, therefore the processor added its sequence number in the response.

    ```json
    --8<-- "examples/snippets/batch/samples/sampleKinesisResponse.json"
    ```

=== "Sample event"

    ```json
    --8<-- "examples/snippets/batch/samples/sampleKinesisEvent.json"
    ```

### Processing messages from DynamoDB

Processing batches from DynamoDB Streams works in three stages:

1. Instantiate **`BatchProcessor`** and choose **`EventType.DynamoDBStreams`** for the event type
2. Define your function to handle each batch record, and use the `DynamoDBRecord` type annotation for autocompletion
3. Use **`processPartialResponse`** to kick off processing

???+ info
    This code example optionally uses Logger for completion.

=== "index.ts"

    ```typescript hl_lines="1-5 9 12 24-26"
    --8<-- "examples/snippets/batch/gettingStartedDynamoDBStreams.ts"
    ```

    1.  Creates a partial failure batch processor for DynamoDB Streams. See [partial failure mechanics for details](#partial-failure-mechanics)

=== "Sample response"

    The second record failed to be processed, therefore the processor added its sequence number in the response.

    ```json
    --8<-- "examples/snippets/batch/samples/sampleDynamoDBStreamsResponse.json"
    ```

=== "Sample event"

    ```json
    --8<-- "examples/snippets/batch/samples/sampleDynamoDBStreamsEvent.json"
    ```

### Error handling

By default, we catch any exception raised by your record handler function. This allows us to **(1)** continue processing the batch, **(2)** collect each batch item that failed processing, and **(3)** return the appropriate  response correctly without failing your Lambda function execution.

=== "Sample error handling with custom exception"

    ```typescript hl_lines="25"
    --8<--
     examples/snippets/batch/gettingStartedErrorHandling.ts::24
     examples/snippets/batch/gettingStartedErrorHandling.ts:26:30
     examples/snippets/batch/gettingStartedErrorHandling.ts:32:
    --8<--
    ```

    1. Any exception works here. See [extending `BatchProcessor` section, if you want to override this behavior.](#extending-batchprocessor)

    2. Errors raised in `recordHandler` will propagate to `processPartialResponse`. <br/><br/> We catch them and include each failed batch item identifier in the response object (see `Sample response` tab).

=== "Sample response"

    ```json
    --8<-- "examples/snippets/batch/samples/sampleSQSResponse.json"
    ```

### Partial failure mechanics

All records in the batch will be passed to this handler for processing, even if exceptions are thrown - Here's the behaviour after completing the batch:

* **All records successfully processed**. We will return an empty list of item failures `{'batchItemFailures': []}`
* **Partial success with some exceptions**. We will return a list of all item IDs/sequence numbers that failed processing
* **All records failed to be processed**. We will throw a `FullBatchFailureError` error with a list of all the errors thrown while processing unless `throwOnFullBatchFailure` is disabled.

The following sequence diagrams explain how each Batch processor behaves under different scenarios.

#### SQS Standard

> Read more about [Batch Failure Reporting feature in AWS Lambda](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html#services-sqs-batchfailurereporting){target="_blank"}.

Sequence diagram to explain how [`BatchProcessor` works](#processing-messages-from-sqs) with SQS Standard queues.

<center>
```mermaid
--8<-- "examples/snippets/batch/diagrams/sqs.mermaid"
```
<i>SQS mechanism with Batch Item Failures</i>
</center>

#### SQS FIFO

> Read more about [Batch Failure Reporting feature in AWS Lambda](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html#services-sqs-batchfailurereporting){target="_blank"}.

Sequence diagram to explain how [`SqsFifoPartialProcessor` works](#fifo-queues) with SQS FIFO queues without `skipGroupOnError` flag.

<center>
```mermaid
--8<-- "examples/snippets/batch/diagrams/sqs_fifo.mermaid"
```
<i>SQS FIFO mechanism with Batch Item Failures</i>
</center>

Sequence diagram to explain how [`SqsFifoPartialProcessor` works](#fifo-queues) with SQS FIFO queues with `skipGroupOnError` flag.

<center>
```mermaid
--8<-- "examples/snippets/batch/diagrams/sqs_fifo_skip_group.mermaid"
```
<i>SQS FIFO mechanism with Batch Item Failures</i>
</center>

#### Kinesis and DynamoDB Streams

> Read more about [Batch Failure Reporting feature](https://docs.aws.amazon.com/lambda/latest/dg/with-kinesis.html#services-kinesis-batchfailurereporting){target="_blank"}.

Sequence diagram to explain how `BatchProcessor` works with both [Kinesis Data Streams](#processing-messages-from-kinesis) and [DynamoDB Streams](#processing-messages-from-dynamodb).

For brevity, we will use `Streams` to refer to either services. For theory on stream checkpoints, see this [blog post](https://aws.amazon.com/blogs/compute/optimizing-batch-processing-with-custom-checkpoints-in-aws-lambda/){target="_blank"}

<center>
```mermaid
--8<-- "examples/snippets/batch/diagrams/streams.mermaid"
```
<i>Kinesis and DynamoDB streams mechanism with single batch item failure</i>
</center>

The behavior changes slightly when there are multiple item failures. Stream checkpoint is updated to the lowest sequence number reported.

!!! important "Note that the batch item sequence number could be different from batch item number in the illustration."

<center>
```mermaid
--8<-- "examples/snippets/batch/diagrams/streams_multiple_failures.mermaid"
```
<i>Kinesis and DynamoDB streams mechanism with multiple batch item failures</i>
</center>

## Advanced

### Parser integration

The Batch Processing utility integrates with the [Parser utility](./parser.md) to automatically validate and parse each batch record before processing. This ensures your record handler receives properly typed and validated data, eliminating the need for manual parsing and validation.

To enable parser integration, import the `parser` function from `@aws-lambda-powertools/batch/parser` and pass it along with a schema when instantiating the `BatchProcessor`. This requires you to also [install the Parser utility](./parser.md#getting-started).

```typescript
import { parser } from '@aws-lambda-powertools/batch/parser';
```

You have two approaches for schema validation:

1. **Item schema only** (`innerSchema`) - Focus on your payload schema, we handle extending the base event structure
2. **Full event schema** (`schema`) - Validate the entire event record structure with complete control

!!! note "Synchronous validation"
    As with the Parser utility, your schema must validate synchronously: a schema that returns a promise, such as one using Zod's `refine` with an `async` function, is reported as a failed record instead of being awaited.

#### Benefits of parser integration

Parser integration eliminates runtime errors from malformed data and provides compile-time type safety, making your code more reliable and easier to maintain. Invalid records are automatically marked as failed and won't reach your handler, reducing defensive coding.

=== "Without parser integration"

    ```typescript
    const recordHandler = async (record: SQSRecord) => {
      // Manual parsing with no type safety
      const payload = JSON.parse(record.body); // any type
      console.log(payload.name); // No autocomplete, runtime errors possible
    };
    ```

=== "With parser integration"

    ```typescript
    const mySchema = z.object({ name: z.string(), age: z.number() });
    
    const recordHandler = async (record: ParsedRecord<SQSRecord, z.infer<typeof mySchema>>) => {
      // Automatic validation and strong typing
      console.log(record.body.name); // Full type safety and autocomplete
    };
    ```

#### Using item schema only

When you want to focus on validating your payload without dealing with the full event structure, use `innerSchema`. We automatically extend the base event schema for you, reducing boilerplate code while still validating the entire record.

Available transformers by event type:

| Event Type | Base Schema               | Available Transformers       | When to use transformer                                        |
|------------|---------------------------|------------------------------|----------------------------------------------------------------|
| SQS        | `SqsRecordSchema`         | `json`, `base64`             | `json` for stringified JSON, `base64` for encoded data         |
| Kinesis    | `KinesisDataStreamRecord` | `base64`                     | Required for Kinesis data (always base64 encoded)              |
| DynamoDB   | `DynamoDBStreamRecord`    | `unmarshall`                 | Required to convert DynamoDB attribute values to plain objects |

=== "SQS with JSON payload"

    ```typescript hl_lines="6 12-15 19-21 27-28"
    --8<-- "examples/snippets/batch/advanced_parser_item_sqs.ts"
    ```

=== "Sample Event"

    ```json hl_lines="6 22"
    --8<-- "examples/snippets/batch/samples/parser_SQS.json"
    ```

!!! note
    If `innerSchema` is used with DynamoDB streams, the schema will be applied to both the `NewImage` and the `OldImage` by default, and both stay optional so that `INSERT` and `REMOVE` records, which carry only one of the two images, still parse. If you want to have dedicated schemas, see the section below.

!!! tip
    Define your `innerSchema` outside the handler, as in the example above. The extended schema is built once per `innerSchema` object and reused across invocations, so creating a new schema on every invocation rebuilds it each time.

#### Using full event schema

For complete control over validation, extend the built-in schemas with your custom payload schema. This approach gives you full control over the entire event structure.

=== "SQS"

    ```typescript hl_lines="6 15-17 22-24 30-31"
    --8<-- "examples/snippets/batch/advanced_parser_sqs.ts"
    ```

=== "Kinesis Data Streams"

    ```typescript hl_lines="6 18-23 28-32 39 41-44"
    --8<-- "examples/snippets/batch/advanced_parser_Kinesis.ts"
    ```

=== "DynamoDB Streams"

    ```typescript hl_lines="6 17-19 24-28 34 35"
    --8<-- "examples/snippets/batch/advanced_parser_DynamoDB.ts"
    ```

#### Typed record handlers with ParsedRecord

To get full type safety in your record handlers, use the `ParsedRecord` utility type:

```typescript
import type { ParsedRecord } from '@aws-lambda-powertools/batch';

// For most cases - single schema
type MyRecord = ParsedRecord<SQSRecord, z.infer<typeof mySchema>>;

// For DynamoDB - separate schemas for NewImage and OldImage
type MyDynamoRecord = ParsedRecord<DynamoDBRecord, z.infer<typeof newSchema>, z.infer<typeof oldSchema>>;
```

This eliminates verbose type annotations and provides clean autocompletion for your parsed data.

### Accessing processed messages

Use the `BatchProcessor` directly in your function to access a list of all returned values from your `recordHandler` function.

* **When successful**. We will include a tuple with `success`, the result of `recordHandler`, and the batch record
* **When failed**. We will include a tuple with `fail`, exception as a string, and the batch record

```typescript hl_lines="17 19-20 23 28" title="Accessing processed messages"
--8<-- "examples/snippets/batch/accessProcessedMessages.ts"
```

1. The processor requires the records array. This is typically handled by `processPartialResponse`.
2. You need to register the `batch`, the `recordHandler` function, and optionally the `context` to access the Lambda context.

### Accessing Lambda Context

Within your `recordHandler` function, you might need access to the Lambda context to determine how much time you have left before your function times out.

We can automatically inject the [Lambda context](https://docs.aws.amazon.com/lambda/latest/dg/typescript-context.html){target="_blank"} into your `recordHandler` as optional second argument if you pass it to the `processPartialResponse` function.

```typescript hl_lines="12 27"
--8<-- "examples/snippets/batch/accessLambdaContext.ts"
```

### Working with full batch failures

By default, the `BatchProcessor` will throw a `FullBatchFailureError` if all records in the batch fail to process, we do this to reflect the failure in your operational metrics. If you call `process()` yourself and catch this error, `response()` still lists every failed record.

When working with functions that handle batches with a small number of records, or when you use errors as a flow control mechanism, this behavior might not be desirable as your function might generate an unnaturally high number of errors. When this happens, the [Lambda service will scale down the concurrency of your function](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html#services-sqs-backoff-strategy){target="_blank"}, potentially impacting performance.

For these scenarios, you can set the `throwOnFullBatchFailure` option to `false` when calling.

```typescript hl_lines="17"
--8<-- "examples/snippets/batch/noThrowOnFullBatchFailure.ts"
```

### Extending BatchProcessor

You might want to bring custom logic to the existing `BatchProcessor` to slightly override how we handle successes and failures.

For these scenarios, you can subclass `BatchProcessor` and quickly override `successHandler` and `failureHandler` methods:

* **`successHandler()`** – Keeps track of successful batch records
* **`failureHandler()`** – Keeps track of failed batch records

Let's suppose you'd like to add a metric named `BatchRecordFailures` for each batch record that failed processing

```typescript hl_lines="3 15 19 26-28 34" title="Extending failure handling mechanism in BatchProcessor"
--8<-- "examples/snippets/batch/extendingFailure.ts"
```

### Sequential processing

By default, the `BatchProcessor` processes records in parallel using `Promise.all()`. However, if you need to preserve the order of records, you can set the `processInParallel` option to `false` to process records sequentially.

!!! important "If the `processInParallel` option is not provided, the `BatchProcessor` will process records in parallel."

When processing records from SQS FIFO queues, we recommend using the [`SqsFifoPartialProcessor`](#fifo-queues) class, which guarantees ordering of records and implements a short-circuit mechanism to skip processing records from a different message group ID.

```typescript hl_lines="8 17" title="Sequential processing"
--8<-- "examples/snippets/batch/sequentialAsyncProcessing.ts"
```

### Create your own partial processor

You can create your own partial batch processor from scratch by inheriting the `BasePartialProcessor` class, and implementing the `prepare()`, `clean()`, `processRecord()` and `processRecordSync()` abstract methods.

<center>
```mermaid
classDiagram
    direction LR
    class BasePartialProcessor {
        <<interface>>
        +prepare()
        +clean()
        +processRecord(record: BaseRecord)
        +processRecordSync(record: BaseRecord)
    }
    class YourCustomProcessor {
        +prepare()
        +clean()
        +processRecord(record: BaseRecord)
        +processRecordSync(record: BaseRecord)
    }
    BasePartialProcessor <|-- YourCustomProcessor : extends
```
<i>Visual representation to bring your own processor</i>
</center>

* **`prepare()`** – called once before the batch is processed. Call `super.prepare()` to clear the results of the previous batch
* **`clean()`** – called once after the batch is processed. Call `super.clean()` to add the failed records to the response. Don't start asynchronous work here, because it isn't awaited
* **`processRecord()`** – handles all processing logic for each individual message of a batch, including calling the `recordHandler` (`this.handler`)
* **`processRecordSync()`** – only used by `processPartialResponseSync`, otherwise define it in your class and throw an error

You can then pass this class to `processPartialResponse` to process the records in your Lambda handler function.

```typescript hl_lines="19 33 43 57 77 92" title="Creating a custom batch processor"
--8<-- "examples/snippets/batch/customPartialProcessor.ts"
```

## Tracing with AWS X-Ray

You can use Tracer to create subsegments for each batch record processed. To do so, you can open a new subsegment for each record, and close it when you're done processing it. When adding annotations and metadata to the subsegment, you can do so directly without calling `tracer.setSegment(subsegment)`. This allows you to work with the subsegment directly and avoid having to either pass the parent subsegment around or have to restore the parent subsegment at the end of the record processing.

```typescript
--8<-- "examples/snippets/batch/advancedTracingRecordHandler.ts"
```

1. Retrieve the current segment, then create a subsegment for the record being processed
2. You can add annotations and metadata to the subsegment directly without calling `tracer.setSegment(subsegment)`
3. Close the subsegment when you're done processing the record

## Testing your code

As there is no external calls, you can unit test your code with `BatchProcessor` quite easily.

**Example**:

Given a SQS batch where the first batch record succeeds and the second fails processing, we should have a single item reported in the function response.

=== "index.test.ts"

    ```typescript
    --8<-- "examples/snippets/batch/testingYourCode.ts"
    ```

=== "index.ts"

    ```typescript
    --8<-- "examples/snippets/batch/gettingStartedSQS.ts"
    ```

=== "Sample SQS event"

    ```json title="events/sqs_event.json"
    --8<-- "examples/snippets/batch/samples/sampleSQSEvent.json"
    ```
