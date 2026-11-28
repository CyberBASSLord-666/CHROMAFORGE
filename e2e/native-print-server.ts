import { createServer, type IncomingHttpHeaders } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

/** The local companion receives a real File upload while static assets come from the tested build. */
export async function startPrintFixture(baseURL: string, key: string, output: Buffer) {
  const prints: { headers: IncomingHttpHeaders; body: Buffer }[] = [];
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/native/v1/')) {
        if (request.headers.authorization !== 'Bearer ' + key) {
          response.writeHead(401).end();
          return;
        }
        requests.push(request.method + ' ' + url.pathname);
        if (request.method === 'GET' && url.pathname === '/native/v1/plugin') {
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              id: 'print-test-gain',
              name: 'Studio gain',
              manufacturer: 'Fixture',
              kind: 'effect',
              parameters: [{ id: 'gain', name: 'Gain', value: 1, display: '100%' }],
            }),
          );
          return;
        }
        if (request.method === 'POST' && url.pathname === '/native/v1/render') {
          const blocks: Buffer[] = [];
          for await (const chunk of request) blocks.push(Buffer.from(chunk));
          prints.push({ headers: request.headers, body: Buffer.concat(blocks) });
          response.writeHead(200, { 'Content-Type': 'audio/wav' }).end(output);
          return;
        }
        response.writeHead(404).end();
        return;
      }
      if (request.method !== 'GET') {
        response.writeHead(405).end();
        return;
      }
      const asset = new URL(baseURL);
      asset.pathname = url.pathname;
      asset.search = url.search;
      const upstream = await fetch(asset, { redirect: 'error' });
      response.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      });
      response.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      if (!response.headersSent) response.writeHead(502);
      response.end(String(error));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    prints,
    requests,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
