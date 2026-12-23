import { writeFileSync } from 'node:fs';
import { app } from './advanced_openapi_schema.js'; // (1)!

const document = app.getOpenAPIDocument({
  title: 'Todos API',
  version: '1.0.0',
  servers: [{ url: 'https://api.example.com' }],
});

writeFileSync('openapi.json', JSON.stringify(document, null, 2));
