'use strict';

const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_WSL_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe');

// Persistent WSL-side multiplexed TCP-over-stdio relay.
// Frame format: [type:1][connId:4BE][len:4BE][payload:len]
// Types: 1=OPEN, 2=DATA, 3=END, 4=CLOSE, 5=READY(payload:2B wslPortBE)
const PY_RELAY_SCRIPT = [
  'import selectors, socket, struct, sys, threading',
  'sel = selectors.DefaultSelector()',
  'conns = {}',
  'lock = threading.Lock()',
  'out_lock = threading.Lock()',
  'next_id = 1',
  'srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)',
  'srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)',
  'srv.bind(("127.0.0.1", 0))',
  'srv.listen(64)',
  'srv.setblocking(False)',
  'port = srv.getsockname()[1]',
  'def send_frame(t, cid, payload=b""):',
  '    head = struct.pack(">BII", t, cid, len(payload))',
  '    with out_lock:',
  '        sys.stdout.buffer.write(head + payload if payload else head)',
  '        sys.stdout.buffer.flush()',
  'def drop(cid, notify=True):',
  '    with lock:',
  '        s = conns.pop(cid, None)',
  '    if s is not None:',
  '        try: sel.unregister(s)',
  '        except Exception: pass',
  '        try: s.close()',
  '        except Exception: pass',
  '        if notify: send_frame(4, cid)',
  'def stdin_loop():',
  '    buf = bytearray()',
  '    while True:',
  '        chunk = sys.stdin.buffer.read1(65536) if hasattr(sys.stdin.buffer, "read1") else sys.stdin.buffer.read(65536)',
  '        if not chunk: break',
  '        buf.extend(chunk)',
  '        while len(buf) >= 9:',
  '            t, cid, length = struct.unpack_from(">BII", buf, 0)',
  '            if len(buf) < 9 + length: break',
  '            payload = bytes(buf[9:9+length])',
  '            del buf[:9+length]',
  '            with lock: s = conns.get(cid)',
  '            if t == 2 and s is not None:',
  '                try: s.sendall(payload)',
  '                except Exception: drop(cid, True)',
  '            elif t == 3 and s is not None:',
  '                try: s.shutdown(socket.SHUT_WR)',
  '                except Exception: pass',
  '            elif t == 4:',
  '                drop(cid, False)',
  '    with lock: ids = list(conns.keys())',
  '    for cid in ids: drop(cid, False)',
  '    try: sel.close()',
  '    except Exception: pass',
  '    try: srv.close()',
  '    except Exception: pass',
  '    sys.exit(0)',
  'def on_accept(sock):',
  '    global next_id',
  '    c, _ = sock.accept()',
  '    c.setblocking(False)',
  '    try: c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)',
  '    except Exception: pass',
  '    with lock:',
  '        cid = next_id',
  '        next_id = 1 if next_id >= 0x7fffffff else next_id + 1',
  '        conns[cid] = c',
  '    sel.register(c, selectors.EVENT_READ, cid)',
  '    send_frame(1, cid)',
  'def on_read(c, cid):',
  '    try: data = c.recv(65536)',
  '    except BlockingIOError: return',
  '    except Exception: drop(cid, True); return',
  '    if not data:',
  '        try: sel.unregister(c)',
  '        except Exception: pass',
  '        send_frame(3, cid)',
  '    else:',
  '        send_frame(2, cid, data)',
  'sel.register(srv, selectors.EVENT_READ, 0)',
  'threading.Thread(target=stdin_loop, daemon=True).start()',
  'send_frame(5, 0, struct.pack(">H", port))',
  'while True:',
  '    try: events = sel.select(timeout=1.0)',
  '    except Exception: break',
  '    for key, _ in events:',
  '        if key.data == 0: on_accept(key.fileobj)',
  '        else: on_read(key.fileobj, key.data)',
].join('\n');

const PY_PATCH_SERVER_SCRIPT = [
  'import mmap, os, re, shutil, stat, struct, sys, zlib',
  'src = os.path.expandvars(os.path.expanduser(sys.argv[1]))',
  'if not os.path.isfile(src):',
  '    print(src)',
  '    sys.exit(0)',
  'dst_dir = os.path.dirname(src) + "-agy-lab"',
  'dst = os.path.join(dst_dir, os.path.basename(src))',
  'meta = dst + ".meta"',
  'st = os.stat(src)',
  'sig = f"{st.st_size}:{st.st_mtime_ns}"',
  'try:',
  '    if os.path.isfile(dst) and open(meta).read().strip() == sig:',
  '        print(dst)',
  '        sys.exit(0)',
  'except Exception:',
  '    pass',
  'os.makedirs(dst_dir, exist_ok=True)',
  'tmp = dst + f".tmp.{os.getpid()}"',
  'shutil.copy2(src, tmp)',
  'os.chmod(tmp, st.st_mode | stat.S_IXUSR)',
  'ROLE_FILTER = re.compile(r\'d\\.has\\(f\\.modelId\\.replace\\(([A-Za-z_$][\\w$]*),""\\)\\)\')',
  'try:',
  '    with open(tmp, "r+b") as f:',
  '        with mmap.mmap(f.fileno(), 0) as b:',
  '            lm = list(re.finditer(rb"PK\\x03\\x04.{26}main\\.js", b, re.S))',
  '            if len(lm) != 1: raise RuntimeError("local main.js not unique")',
  '            loc = lm[0].start()',
  '            flags, method = struct.unpack_from("<HH", b, loc + 6)',
  '            crc, size, raw_size = struct.unpack_from("<III", b, loc + 14)',
  '            nlen, elen = struct.unpack_from("<HH", b, loc + 26)',
  '            if flags != 0 or method != 8: raise RuntimeError("unsupported zip layout")',
  '            dstart = loc + 30 + nlen + elen',
  '            pos = dstart + size',
  '            cents = []',
  '            while True:',
  '                pos = b.find(b"PK\\x01\\x02", pos)',
  '                if pos < 0: break',
  '                if b[pos + 46:pos + 53] == b"main.js" and struct.unpack_from("<III", b, pos + 16) == (crc, size, raw_size):',
  '                    cents.append(pos)',
  '                pos += 4',
  '            if len(cents) != 1: raise RuntimeError("central main.js not unique")',
  '            cen = cents[0]',
  '            source = zlib.decompress(b[dstart:dstart + size], -15).decode("utf-8")',
  '            if len(ROLE_FILTER.findall(source)) != 1: raise RuntimeError("role filter not unique")',
  '            patched = ROLE_FILTER.sub(r\'(\\g<0>||f.modelId.startsWith("agy-ext-"))\', source).encode("utf-8")',
  '            comp = zlib.compress(patched, level=9, wbits=-15)',
  '            if len(comp) > size: raise RuntimeError("patched renderer too large")',
  '            mdata = struct.pack("<III", zlib.crc32(patched), len(comp), len(patched))',
  '            b[loc + 14:loc + 26] = mdata',
  '            b[cen + 16:cen + 28] = mdata',
  '            b[dstart:dstart + size] = comp + b"\\x00" * (size - len(comp))',
  '    os.replace(tmp, dst)',
  '    with open(meta, "w") as mf: mf.write(sig)',
  '    print(dst)',
  'except Exception as e:',
  '    try: os.unlink(tmp)',
  '    except Exception: pass',
  '    sys.stderr.write(f"agy-lab wsl patch skipped: {e}\\n")',
  '    print(src)',
].join('\n');

function encodeFrame(type, id, payload = null) {
  const data = payload ? (Buffer.isBuffer(payload) ? payload : Buffer.from(payload)) : Buffer.alloc(0);
  const head = Buffer.allocUnsafe(9);
  head[0] = type;
  head.writeUInt32BE(id >>> 0, 1);
  head.writeUInt32BE(data.length >>> 0, 5);
  return data.length ? Buffer.concat([head, data]) : head;
}

async function startWslCloudBridge({
  distro,
  targetUrl,
  wslExe = DEFAULT_WSL_EXE,
  spawnProcess = spawn,
  readyTimeoutMs = 10000,
} = {}) {
  const parsed = new URL(targetUrl);
  const targetHost = parsed.hostname || '127.0.0.1';
  const targetPort = Number(parsed.port);
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new Error(`Invalid cloud proxy target URL: ${targetUrl}`);
  }

  const cmd = distro ? wslExe : 'python3';
  const args = distro
    ? ['-d', distro, '--', 'python3', '-u', '-c', PY_RELAY_SCRIPT]
    : ['-u', '-c', PY_RELAY_SCRIPT];

  const child = spawnProcess(cmd, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const sockets = new Map();
  let rxBuf = Buffer.alloc(0);
  let closed = false;

  function dropSocket(id, notify) {
    const sock = sockets.get(id);
    if (!sock) return;
    sockets.delete(id);
    try { sock.destroy(); } catch {}
    if (notify && child.stdin && !child.stdin.destroyed) {
      child.stdin.write(encodeFrame(4, id));
    }
  }

  function handleFrames() {
    while (rxBuf.length >= 9) {
      const type = rxBuf[0];
      const id = rxBuf.readUInt32BE(1);
      const len = rxBuf.readUInt32BE(5);
      if (rxBuf.length < 9 + len) break;
      const payload = rxBuf.subarray(9, 9 + len);
      rxBuf = rxBuf.subarray(9 + len);

      if (type === 1) {
        if (closed) {
          if (child.stdin && !child.stdin.destroyed) child.stdin.write(encodeFrame(4, id));
          continue;
        }
        const sock = net.createConnection({ host: targetHost, port: targetPort });
        sock.setNoDelay(true);
        sockets.set(id, sock);
        sock.on('data', (d) => {
          if (child.stdin && !child.stdin.destroyed) child.stdin.write(encodeFrame(2, id, d));
        });
        sock.on('end', () => {
          if (child.stdin && !child.stdin.destroyed) child.stdin.write(encodeFrame(3, id));
        });
        sock.on('error', () => dropSocket(id, true));
        sock.on('close', () => {
          if (sockets.delete(id) && child.stdin && !child.stdin.destroyed) {
            child.stdin.write(encodeFrame(4, id));
          }
        });
      } else if (type === 2) {
        const sock = sockets.get(id);
        if (sock && !sock.destroyed) sock.write(payload);
      } else if (type === 3) {
        const sock = sockets.get(id);
        if (sock && !sock.destroyed) sock.end();
      } else if (type === 4) {
        dropSocket(id, false);
      }
    }
  }

  const wslPort = await new Promise((resolve, reject) => {
    let settled = false;
    const stderrChunks = [];
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('WSL cloud bridge startup timed out'));
    }, readyTimeoutMs);

    const finish = (ok, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) resolve(val); else reject(val);
    };

    child.stderr?.on('data', (d) => stderrChunks.push(d));
    child.stdout.on('data', (chunk) => {
      rxBuf = rxBuf.length ? Buffer.concat([rxBuf, chunk]) : chunk;
      if (!settled) {
        if (rxBuf.length >= 11 && rxBuf[0] === 5 && rxBuf.readUInt32BE(5) === 2) {
          const port = rxBuf.readUInt16BE(9);
          rxBuf = rxBuf.subarray(11);
          finish(true, port);
          if (rxBuf.length) handleFrames();
        }
        return;
      }
      handleFrames();
    });
    child.on('error', (err) => finish(false, err));
    child.on('exit', (code) => {
      for (const s of sockets.values()) { try { s.destroy(); } catch {} }
      sockets.clear();
      const errMsg = Buffer.concat(stderrChunks).toString('utf8').trim();
      finish(false, new Error(`WSL cloud bridge exited (code=${code})${errMsg ? ': ' + errMsg : ''}`));
    });
  });

  return {
    url: `http://127.0.0.1:${wslPort}`,
    port: wslPort,
    async close() {
      if (closed) return;
      closed = true;
      for (const s of sockets.values()) { try { s.destroy(); } catch {} }
      sockets.clear();
      try { child.stdin?.end(); } catch {}
      try { child.kill(); } catch {}
    },
  };
}

async function ensurePatchedWslServer({
  distro,
  binaryPath,
  wslExe = DEFAULT_WSL_EXE,
  spawnProcess = spawn,
  timeoutMs = 30000,
} = {}) {
  if (!binaryPath) return binaryPath;
  const cmd = distro ? wslExe : 'python3';
  const args = distro
    ? ['-d', distro, '--', 'python3', '-c', PY_PATCH_SERVER_SCRIPT, binaryPath]
    : ['-c', PY_PATCH_SERVER_SCRIPT, binaryPath];

  return new Promise((resolve) => {
    const child = spawnProcess(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve(binaryPath);
    }, timeoutMs);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(binaryPath);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const stderrText = Buffer.concat(err).toString('utf8').trim();
      if (stderrText) console.warn(stderrText);
      const resolved = Buffer.concat(out).toString('utf8').trim().split(/\r?\n/).pop();
      if (code === 0 && resolved) resolve(resolved);
      else resolve(binaryPath);
    });
  });
}

module.exports = {
  PY_RELAY_SCRIPT,
  PY_PATCH_SERVER_SCRIPT,
  startWslCloudBridge,
  ensurePatchedWslServer,
};
