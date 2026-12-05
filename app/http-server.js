import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "./files.js";

function requestBody(incoming, response, limit) {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  let size = 0;
  const finishEarly = () => {
    response.shouldKeepAlive = false;
    void chunks.return().catch(() => {});
  };
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) return controller.close();
        size += value.byteLength;
        if (size > limit) {
          finishEarly();
          controller.error(new AppError("request", 413));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel: finishEarly
  }, { highWaterMark: 0 });
}

async function respond(incoming, outgoing, handle, limit) {
  try {
    const { method, url, headers } = incoming;
    if (!url.startsWith("/")) {
      outgoing.writeHead(400, { Connection: "close" }).end();
      return;
    }
    if (Number(headers["content-length"]) > limit) {
      outgoing.writeHead(413, { Connection: "close" }).end();
      return;
    }
    const body = (headers["transfer-encoding"] || Number(headers["content-length"]) > 0) &&
      method !== "GET" && method !== "HEAD" ? requestBody(incoming, outgoing, limit) : undefined;
    const response = await handle(new Request(`http://localhost${url}`, {
      method, headers, ...(body ? { body, duplex: "half" } : {})
    }));
    if (!incoming.readableEnded && (headers["transfer-encoding"] || Number(headers["content-length"]) > 0)) {
      outgoing.shouldKeepAlive = false;
    }
    outgoing.statusCode = response.status;
    for (const [name, value] of response.headers) {
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader("set-cookie", cookies);
    if (method === "HEAD" || !response.body) {
      if (response.body) await response.body.cancel();
      outgoing.end();
    } else {
      await pipeline(Readable.fromWeb(response.body), outgoing);
    }
  } catch (error) {
    if (outgoing.destroyed) return;
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(500, { Connection: "close" }).end();
    console.error(error);
  }
}

export async function serveHttp(options) {
  if (process.versions.bun) return Bun.serve(options);
  const { unix, port, hostname, fetch, maxRequestBodySize = Infinity } = options;
  const server = createServer((req, res) => { void respond(req, res, fetch, maxRequestBodySize); });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(unix ? { path: unix } : { port, host: hostname }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.on("error", error => console.error(error));
  return {
    port: server.address()?.port,
    stop(force = false) {
      return new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        if (force) server.closeAllConnections();
      });
    }
  };
}
