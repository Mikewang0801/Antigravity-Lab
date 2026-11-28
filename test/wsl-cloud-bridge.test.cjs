'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const struct = require('node:buffer');
const { startWslCloudBridge, ensurePatchedWslServer } = require('../lab/wsl-cloud-bridge.cjs');

test('WSL2 Python TCP-over-stdio relay forwards GET, POST JSON, and SSE streams', async (t) => {
  const upstream = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url === '/stream' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write(`data: ${JSON.stringify({ echo: body.prompt, step: 1 })}\n\n`);
      await new Promise((r) => setTimeout(r, 20));
      res.write(`data: ${JSON.stringify({ echo: body.prompt, step: 2 })}\n\n`);
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const winUrl = `http://127.0.0.1:${upstream.address().port}`;

  const bridge = await startWslCloudBridge({ distro: '', targetUrl: winUrl });
  t.after(() => bridge.close());

  const health = await (await fetch(`${bridge.url}/health`)).json();
  assert.deepEqual(health, { ok: true });

  const streamRes = await fetch(`${bridge.url}/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'hello-wsl' }),
  });
  assert.equal(streamRes.status, 200);
  const sseText = await streamRes.text();
  assert.ok(sseText.includes('"echo":"hello-wsl"'));
  assert.ok(sseText.includes('"step":1'));
  assert.ok(sseText.includes('"step":2'));
});

test('ensurePatchedWslServer patches embedded main.js ROLE_FILTER without modifying original', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lab-wsl-patch-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const binDir = path.join(tmpDir, '2.35.2');
  fs.mkdirSync(binDir, { recursive: true });
  const origBin = path.join(binDir, 'language_server');

  const rawJs = Buffer.from('function check(d,f){return d.has(f.modelId.replace(tVb,""))&&f.ok;}', 'utf8');
  const compJs = zlib.deflateRawSync(rawJs, { level: 6 });
  const padding = Buffer.alloc(64);
  const storedLen = compJs.length + padding.length;
  const crc = zlib.crc32(rawJs);

  const name = Buffer.from('main.js', 'utf8');
  const localHdr = Buffer.alloc(30 + name.length);
  localHdr.write('PK\x03\x04', 0, 'latin1');
  localHdr.writeUInt16LE(20, 4);
  localHdr.writeUInt16LE(0, 6);
  localHdr.writeUInt16LE(8, 8);
  localHdr.writeUInt32LE(crc >>> 0, 14);
  localHdr.writeUInt32LE(storedLen >>> 0, 18);
  localHdr.writeUInt32LE(rawJs.length >>> 0, 22);
  localHdr.writeUInt16LE(name.length, 26);
  localHdr.writeUInt16LE(0, 28);
  name.copy(localHdr, 30);

  const centralHdr = Buffer.alloc(46 + name.length);
  centralHdr.write('PK\x01\x02', 0, 'latin1');
  centralHdr.writeUInt16LE(20, 4);
  centralHdr.writeUInt16LE(20, 6);
  centralHdr.writeUInt16LE(0, 8);
  centralHdr.writeUInt16LE(8, 10);
  centralHdr.writeUInt32LE(crc >>> 0, 16);
  centralHdr.writeUInt32LE(storedLen >>> 0, 20);
  centralHdr.writeUInt32LE(rawJs.length >>> 0, 24);
  centralHdr.writeUInt16LE(name.length, 28);
  centralHdr.writeUInt32LE(0, 42);
  name.copy(centralHdr, 46);

  const prefix = Buffer.from('ELF_DUMMY_PREFIX');
  const suffix = Buffer.from('ELF_DUMMY_SUFFIX');
  fs.writeFileSync(origBin, Buffer.concat([prefix, localHdr, compJs, padding, centralHdr, suffix]));

  const patchedPath = await ensurePatchedWslServer({ distro: '', binaryPath: origBin });
  assert.notEqual(patchedPath, origBin);
  assert.ok(patchedPath.endsWith('-agy-lab/language_server'));

  const patchedBuf = fs.readFileSync(patchedPath);
  const loc = patchedBuf.indexOf(Buffer.from('PK\x03\x04', 'latin1'));
  const nlen = patchedBuf.readUInt16LE(loc + 26);
  const elen = patchedBuf.readUInt16LE(loc + 28);
  const compSize = patchedBuf.readUInt32LE(loc + 18);
  const dstart = loc + 30 + nlen + elen;
  const patchedJs = zlib.inflateRawSync(patchedBuf.subarray(dstart, dstart + compSize)).toString('utf8');
  assert.ok(patchedJs.includes('f.modelId.startsWith("agy-ext-")'));
});
