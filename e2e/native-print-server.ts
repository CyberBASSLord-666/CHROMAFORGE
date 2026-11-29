import { createServer, type IncomingHttpHeaders } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

interface PrintProcessor {
  plugin: {
    id: string;
    name: string;
    kind: 'effect';
    parameters: { id: string; name: string; value: number }[];
  };
  render(body: Buffer): { wav: Buffer; headers: Record<string, string> };
}

/** The local companion receives a real File upload while static assets come from the tested build. */
export async function startPrintFixture(
  baseURL: string,
  key: string,
  processor: Buffer | PrintProcessor,
) {
  const plugin = Buffer.isBuffer(processor)
    ? {
        id: 'print-test-gain',
        name: 'Studio gain',
        manufacturer: 'Fixture',
        kind: 'effect',
        parameters: [{ id: 'gain', name: 'Gain', value: 1, display: '100%' }],
      }
    : processor.plugin;
  const prints: { headers: IncomingHttpHeaders; body: Buffer }[] = [];
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/native/v1/')) {
        // Match the companion's origin check, including browsers that report a literal "null".
        const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
        if (request.headers.origin !== undefined && request.headers.origin !== origin) {
          response.writeHead(403).end('Open the local studio link.');
          return;
        }
        if (request.headers.authorization !== 'Bearer ' + key) {
          response.writeHead(401).end();
          return;
        }
        requests.push(request.method + ' ' + url.pathname);
        if (request.method === 'GET' && url.pathname === '/native/v1/plugin') {
          response
            .writeHead(200, { 'Content-Type': 'application/json' })
            .end(JSON.stringify(plugin));
          return;
        }
        if (request.method === 'POST' && url.pathname === '/native/v1/render') {
          const blocks: Buffer[] = [];
          for await (const chunk of request) blocks.push(Buffer.from(chunk));
          const body = Buffer.concat(blocks);
          prints.push({ headers: request.headers, body });
          const output = Buffer.isBuffer(processor)
            ? { wav: processor, headers: {} }
            : processor.render(body);
          response
            .writeHead(200, { 'Content-Type': 'audio/wav', ...output.headers })
            .end(output.wav);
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
