import type { HandlerMethodDecorator } from '@aws-lambda-powertools/commons/types';
import type { Segment, Subsegment } from 'aws-xray-sdk-core';
import type { ConfigServiceInterface } from './ConfigServiceInterface.js';

/**
 * Options for the tracer class to be used during initialization.
 *
 * Usage:
 * @example
 * ```typescript
 * const tracerOptions: TracerOptions = {
 *   enabled: true,
 *   serviceName: 'serverlessAirline',
 *   captureHTTPsRequests: true,
 * };
 *
 * const tracer = new Tracer(tracerOptions);
 * ```
 */
type TracerOptions = {
  enabled?: boolean;
  serviceName?: string;
  /**
   * Whether to trace outgoing HTTP requests made with the `http`, `https`, or `fetch` modules
   */
  captureHTTPsRequests?: boolean;
  /**
   * @deprecated Use the other Tracer constructor options or `POWERTOOLS_*` environment variables instead.
   */
  customConfigService?: ConfigServiceInterface;
};

/**
 * Options for handler decorators and middleware.
 *
 * **Middleware usage**
 *
 * @example
 * ```typescript
 * import middy from '@middy/core';
 *
 * const tracer = new Tracer();
 *
 * const lambdaHandler = async (_event: any, _context: any): Promise<void> => {};
 *
 * export const handler = middy(lambdaHandler)
 *  .use(captureLambdaHandler(tracer, { captureResponse: false }));
 * ```
 *
 * **Decorator usage**
 *
 * @example
 * ```typescript
 * const tracer = new Tracer();
 *
 * class Lambda implements LambdaInterface {
 *   @tracer.captureLambdaHandler({ captureResponse: false })
 *   public async handler(_event: any, _context: any): Promise<void> {}
 * }
 *
 * const handlerClass = new Lambda();
 * export const handler = handlerClass.handler.bind(handlerClass);
 * ```
 *
 * @property captureResponse - Whether to capture the Lambda handler response as subsegment metadata (default: true)
 */
type CaptureLambdaHandlerOptions = {
  captureResponse?: boolean;
};

/**
 * Options for method decorators.
 *
 * Usage:
 * @example
 * ```typescript
 * const tracer = new Tracer();
 *
 * class Lambda implements LambdaInterface {
 *   @tracer.captureMethod({ subSegmentName: 'gettingChargeId', captureResponse: false })
 *   private getChargeId(): string {
 *     return 'foo bar';
 *   }
 *
 *   @tracer.captureLambdaHandler({ captureResponse: false })
 *   public async handler(_event: any, _context: any): Promise<void> {
 *     this.getChargeId();
 *   }
 * }
 *
 * const handlerClass = new Lambda();
 * export const handler = handlerClass.handler.bind(handlerClass);
 * ```
 *
 * @property subSegmentName - (_optional_) - Set a custom name for the subsegment
 * @property captureResponse - (_optional_) - Disable response serialization as subsegment metadata (default: true)
 */
type CaptureMethodOptions = {
  subSegmentName?: string;
  captureResponse?: boolean;
};

/**
 * Represents any class method.
 */
// biome-ignore lint/suspicious/noExplicitAny: this is a generic type that is intentionally open
type AnyClassMethod = (...args: any[]) => any;
/**
 * Represents any class.
 */
// biome-ignore lint/suspicious/noExplicitAny: this is a generic type that is intentionally open
type AnyClass = new (...args: any[]) => any;

/**
 * Describes the decorator returned by {@link Tracer.captureMethod | `Tracer.captureMethod()`}.
 *
 * @typeParam T - The class that the decorated method belongs to
 */
type MethodDecorator<T extends AnyClass> = (
  target: InstanceType<T>,
  propertyKey: string | symbol,
  descriptor: TypedPropertyDescriptor<AnyClassMethod>
) => void;

/**
 * Describes the {@link Tracer | `Tracer`} class.
 */
interface TracerInterface {
  addErrorAsMetadata(error: Error, remote?: boolean): void;
  addResponseAsMetadata(data?: unknown, methodName?: string): void;
  addServiceNameAnnotation(): void;
  annotateColdStart(): void;
  captureAWS<T>(aws: T): undefined | T;
  captureAWSv3Client<T>(service: T): undefined | T;
  captureAWSClient<T>(service: T): undefined | T;
  captureLambdaHandler(
    options?: CaptureLambdaHandlerOptions
  ): HandlerMethodDecorator;
  captureMethod<T extends AnyClass>(
    options?: CaptureMethodOptions
  ): MethodDecorator<T>;
  getSegment(): Segment | Subsegment | undefined;
  getRootXrayTraceId(): string | undefined;
  isTraceSampled(): boolean;
  isTracingEnabled(): boolean;
  putAnnotation: (key: string, value: string | number | boolean) => void;
  putMetadata: (
    key: string,
    value: unknown,
    namespace?: string | undefined
  ) => void;
  setSegment(segment: Segment | Subsegment): void;
}

export type {
  AnyClass,
  AnyClassMethod,
  CaptureLambdaHandlerOptions,
  CaptureMethodOptions,
  HandlerMethodDecorator,
  MethodDecorator,
  TracerInterface,
  TracerOptions,
};
