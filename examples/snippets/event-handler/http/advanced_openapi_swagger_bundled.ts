import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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

const assets = new Map<string, string>();

const serveAsset = async (fileName: string, contentType: string) => {
  let body = assets.get(fileName);
  if (body === undefined) {
    body = await readFile(
      join(process.env.LAMBDA_TASK_ROOT ?? '', fileName), // (1)!
      'utf8'
    );
    assets.set(fileName, body);
  }
  return new Response(body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
    },
  });
};

app.get(
  '/swagger-ui.css',
  () => serveAsset('swagger-ui.css', 'text/css; charset=utf-8'),
  { openapi: { includeInDocument: false } }
);

app.get(
  '/swagger-ui-bundle.js',
  () => serveAsset('swagger-ui-bundle.js', 'text/javascript; charset=utf-8'),
  { openapi: { includeInDocument: false } }
);

app.get(
  '/swagger',
  () =>
    new Response(
      `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Todos API</title>
    <link rel="stylesheet" href="./swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="./swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({
        url: './openapi.json',
        dom_id: '#swagger-ui',
        validatorUrl: null,
      });
    </script>
  </body>
</html>`, // (2)!
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    ),
  { openapi: { includeInDocument: false } }
);

export const handler = async (event: unknown, context: Context) =>
  app.resolve(event, context);
