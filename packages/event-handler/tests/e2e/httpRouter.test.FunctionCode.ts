import type { Context } from 'aws-lambda';
import { app } from './routers/app.js';

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
