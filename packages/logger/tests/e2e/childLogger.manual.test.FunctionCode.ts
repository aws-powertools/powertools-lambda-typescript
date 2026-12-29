import type { Context } from 'aws-lambda';
import { Logger, LogLevel } from '../../src/index.js';
import type { TestEvent, TestOutput } from '../helpers/types.js';

const PERSISTENT_KEY = process.env.PERSISTENT_KEY || 'persistentKey';
const PERSISTENT_VALUE = process.env.ERSISTENT_VALUE || 'persistentValue';
const PARENT_LOG_MSG = process.env.PARENT_LOG_MSG || 'parent-only-log-msg';
const CHILD_LOG_MSG = process.env.CHILD_LOG_MSG || 'child-only-log-msg';
const CHILD_LOG_LEVEL = process.env.CHILD_LOG_LEVEL?.toUpperCase();

const parentLogger = new Logger({
  persistentLogAttributes: {
    [PERSISTENT_KEY]: PERSISTENT_VALUE,
  },
});

// Create a child logger
const childLogger = parentLogger.createChild({
  logLevel:
    Object.values(LogLevel).find((level) => level === CHILD_LOG_LEVEL) ??
    LogLevel.WARN,
});

export const handler = (
  _event: TestEvent,
  context: Context
): Awaited<TestOutput> => {
  parentLogger.addContext(context);

  childLogger.info(CHILD_LOG_MSG);
  childLogger.error(CHILD_LOG_MSG);
  parentLogger.info(PARENT_LOG_MSG);
  parentLogger.error(PARENT_LOG_MSG);

  return {
    requestId: context.awsRequestId,
  };
};
