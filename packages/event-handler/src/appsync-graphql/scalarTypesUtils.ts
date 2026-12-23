import { randomUUID } from 'node:crypto';

/**
 * String formatted time with optional timezone offset
 *
 * @param now - Current Date object with zero timezone offset
 * @param format - Date format function to apply before adding timezone offset
 * @param timezoneOffset - Timezone offset in hours, defaults to 0
 */
const formattedTime = (
  now: Date,
  format: string,
  timezoneOffset: number
): string => {
  if (!Number.isFinite(timezoneOffset)) {
    throw new RangeError('timezoneOffset must be a finite number of hours');
  }
  if (timezoneOffset < -12 || timezoneOffset > 14) {
    // Reference: https://en.wikipedia.org/wiki/List_of_UTC_offsets
    throw new RangeError(
      'timezoneOffset must be between -12 and +14 (inclusive)'
    );
  }
  const adjustedDate = new Date(
    now.getTime() + timezoneOffset * 60 * 60 * 1000
  );

  const formattedDateParts: Record<string, string> = {
    '%Y': adjustedDate.getUTCFullYear().toString(),
    '%m': (adjustedDate.getUTCMonth() + 1).toString().padStart(2, '0'),
    '%d': adjustedDate.getUTCDate().toString().padStart(2, '0'),
    '%H': adjustedDate.getUTCHours().toString().padStart(2, '0'),
    '%M': adjustedDate.getUTCMinutes().toString().padStart(2, '0'),
    '%S': adjustedDate.getUTCSeconds().toString().padStart(2, '0'),
    '.%f': `.${adjustedDate.getUTCMilliseconds().toString().padStart(3, '0')}`,
  };

  const dateTimeStr = format.replace(
    /%Y|%m|%d|%H|%M|%S|\.%f/g,
    (match) => formattedDateParts[match]
  );

  let postfix: string;
  if (timezoneOffset === 0) {
    postfix = 'Z';
  } else {
    const sign = timezoneOffset > 0 ? '+' : '-';
    const absOffset = Math.abs(timezoneOffset);
    const hours = Math.floor(absOffset);
    const minutes = Math.floor((absOffset - hours) * 60);
    postfix = `${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
  }

  return `${dateTimeStr}${postfix}`;
};

/**
 * Generate a unique identifier of type `ID` for use in GraphQL.
 *
 * This scalar is serialized like a String
 * but isn't meant to be human-readable.
 */
const makeId = () => randomUUID();

/**
 * Generate an `AWSTimestamp` value for use in GraphQL.
 *
 * An integer value representing the number of seconds before or after `1970-01-01-T00:00Z`.
 */
const awsTimestamp = () => Math.floor(Date.now() / 1000);

/**
 * Generate an `AWSDate` value for use in GraphQL.
 *
 * An extended ISO 8601 date string in the format `YYYY-MM-DD`.
 *
 * The offset must be a finite number of hours between -12 and +14, so that the
 * value carries a valid timezone offset; any other offset is rejected with a `RangeError`.
 *
 * @param timezoneOffset - Timezone offset in hours, defaults to 0
 */
const awsDate = (timezoneOffset = 0) =>
  formattedTime(new Date(), '%Y-%m-%d', timezoneOffset);

/**
 * Generate an `AWSTime` value for use in GraphQL.
 *
 * An extended ISO 8601 time string in the format `hh:mm:ss.sss`.
 *
 * The offset must be a finite number of hours between -12 and +14, so that the
 * value carries a valid timezone offset; any other offset is rejected with a `RangeError`.
 *
 * @param timezoneOffset - Timezone offset in hours, defaults to 0
 */
const awsTime = (timezoneOffset = 0) =>
  formattedTime(new Date(), '%H:%M:%S.%f', timezoneOffset);

/**
 * Generate an `AWSDateTime` value for use in GraphQL.
 *
 * An extended ISO 8601 date and time string in the format
 * `YYYY-MM-DDThh:mm:ss.sssZ`.
 *
 * The offset must be a finite number of hours between -12 and +14, so that the
 * value carries a valid timezone offset; any other offset is rejected with a `RangeError`.
 *
 * @param timezoneOffset - Timezone offset in hours, defaults to `0`
 */
const awsDateTime = (timezoneOffset = 0) =>
  formattedTime(new Date(), '%Y-%m-%dT%H:%M:%S.%f', timezoneOffset);

export { awsDate, awsDateTime, awsTime, awsTimestamp, makeId };
