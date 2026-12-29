import { serve } from '@aws-lambda-powertools/event-handler/http/web-function';
import { app } from './routers/app.js';
import { webFunctionRouter } from './routers/webFunctionRouter.js';

app.includeRouter(webFunctionRouter, { prefix: '/web-function' });

await serve(app, { timeoutSeconds: 30 });
