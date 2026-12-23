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
    }); // (1)!
    return Response.json(document);
  },
  { openapi: { includeInDocument: false } }
);

const swaggerUi = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0'; // (2)!

app.get(
  '/swagger',
  () =>
    new Response(
      `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Todos API</title>
    <link rel="stylesheet" href="${swaggerUi}/swagger-ui.css"
      integrity="sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc" crossorigin="anonymous" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="${swaggerUi}/swagger-ui-bundle.js"
      integrity="sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+" crossorigin="anonymous"></script>
    <script>
      SwaggerUIBundle({ url: './openapi.json', dom_id: '#swagger-ui' });
    </script>
  </body>
</html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    ),
  { openapi: { includeInDocument: false } } // (3)!
);

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
