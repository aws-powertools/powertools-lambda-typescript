// Deliberately vulnerable and never executed: checks that the CodeQL rule blocks the pull request.
const { exec } = require('node:child_process');
const { createServer } = require('node:http');

createServer((request, response) => {
  const name = new URL(request.url, 'http://localhost').searchParams.get(
    'name'
  );
  exec(`echo ${name}`, (_error, stdout) => response.end(stdout));
});
