// SPDX-License-Identifier: GPL-3.0-or-later

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { deflateSync, crc32 } from "node:zlib";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    /** Address of a server on another origin than the tests. */
    remote: string;
  }
}

/** Serves a 3x2 image to URL import tests, with and without permission. */
export default async function setup(project: TestProject) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    if (pathname !== "/blocked.png") response.setHeader("access-control-allow-origin", "*");
    if (pathname === "/missing.png") {
      response.writeHead(404).end();
      return;
    }
    const send = () => response.end(png());
    if (pathname === "/slow.png") setTimeout(send, 500);
    else send();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  project.provide("remote", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return () => {
    server.close();
  };
}

function png() {
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 3, 0, 0, 0, 2, 8, 0, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 0, 90, 200, 0, 255, 128, 30]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
