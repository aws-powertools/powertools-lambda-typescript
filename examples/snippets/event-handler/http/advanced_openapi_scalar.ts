import { Router } from '@aws-lambda-powertools/event-handler/http';
import { buildOpenAPIDocument } from '@aws-lambda-powertools/event-handler/http/openapi';
import type { OpenAPIDocument } from '@aws-lambda-powertools/event-handler/types';
import type { Context } from 'aws-lambda';

const app = new Router({ openAPIDocumentFn: buildOpenAPIDocument });

let document: OpenAPIDocument | undefined;

app.get(
  '/openapi.json',
  () => {
    document ??= app.getOpenAPIDocument({
      title: 'Todos API',
      version: '1.0.0',
    });
    return Response.json(document);
  },
  { openapi: { includeInDocument: false } }
);

app.get(
  '/docs',
  () =>
    new Response(
      `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Todos API</title>
  </head>
  <body>
    <div id="app"></div>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.89.0/dist/browser/standalone.js"
      integrity="sha384-xe2T/vWpnA8/GyHv6E94/qAF/Ajwj9UzVI2Q5fRon0voFzu5RRIIc+3+XDsFp5zB" crossorigin="anonymous"></script>
    <script>
      Scalar.createApiReference('#app', { url: './openapi.json' });
    </script>
  </body>
</html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    ),
  { openapi: { includeInDocument: false } }
);

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
