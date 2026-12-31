// Google Cast for the page: finds receivers, connects to one and passes messages along. Chrome has this
// built in, Electron does not. YouTube Music's own code does the rest, through cast-page.js.
// The approach and the message flow follow alpar-t's https://github.com/pear-devs/pear-desktop/pull/4815.
import { BrowserWindow, dialog, ipcMain } from 'electron';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import tls from 'node:tls';

const NS = 'urn:x-cast:com.google.cast.';
const TITLE = 'Cast';

// ---- Finding receivers: one mDNS question, asked on every network card ----

const SERVICE = '_googlecast._tcp.local';
const receivers = new Map(); // id -> { id, name, host, port }

const question = Buffer.concat([
  Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...SERVICE.split('.').map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
  Buffer.from([0, 0, 12, 0x80, 1]), // PTR, answer directly to us
]);

const readName = (packet, start) => {
  const labels = [];
  let at = start;
  let end;
  for (let hops = 0; hops < 64; hops += 1) {
    const length = packet[at];
    if (length >= 0xc0) { // the rest of the name is elsewhere in the packet
      end ??= at + 2;
      at = packet.readUInt16BE(at) & 0x3fff;
    } else if (length) {
      labels.push(packet.toString('utf8', at + 1, at + 1 + length));
      at += length + 1;
    } else break;
  }
  return [labels.join('.'), end ?? at + 1];
};

const readAnswer = (packet, host) => {
  let at = 12;
  for (let i = packet.readUInt16BE(4); i > 0; i -= 1) at = readName(packet, at)[1] + 4;
  const found = { host, port: 8009 };
  let isCast = false;
  for (let i = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10); i > 0; i -= 1) {
    const [name, next] = readName(packet, at);
    const type = packet.readUInt16BE(next);
    const size = packet.readUInt16BE(next + 8);
    const data = next + 10;
    if (name.endsWith(SERVICE)) {
      isCast = true;
      if (type === 33) found.port = packet.readUInt16BE(data + 4); // SRV
      if (type === 16) { // TXT
        for (let j = data; j < data + size; j += packet[j] + 1) {
          const [key, ...value] = packet.toString('utf8', j + 1, j + 1 + packet[j]).split('=');
          if (key === 'id') found.id = value.join('=');
          if (key === 'fn') found.name = value.join('=');
        }
      }
    }
    at = data + size;
  }
  if (isCast && found.id) receivers.set(found.id, { name: 'Cast device', ...found });
};

const discover = () => {
  for (const { address, family, internal } of Object.values(os.networkInterfaces()).flat()) {
    if (family !== 'IPv4' || internal) continue;
    const socket = dgram.createSocket('udp4');
    const ask = () => socket.send(question, 5353, '224.0.0.251', () => {});
    socket.on('error', () => {}); // a card without a network
    socket.on('message', (packet, { address: host }) => {
      try { readAnswer(packet, host); } catch { /* not an answer we can read */ }
    });
    socket.bind(0, address, () => {
      const timers = [0, 300, 1000].map((wait) => setTimeout(ask, wait));
      setTimeout(() => { timers.forEach(clearTimeout); socket.close(); }, 4000);
    });
  }
};

// ---- Talking to a receiver: length-prefixed protobuf messages with JSON inside, over TLS ----

const varint = (value) => {
  const bytes = [];
  let rest = value;
  for (; rest > 127; rest >>>= 7) bytes.push((rest & 127) | 128);
  return Buffer.from([...bytes, rest]);
};
const field = (number, text) => {
  const bytes = Buffer.from(text);
  return Buffer.concat([varint((number << 3) | 2), varint(bytes.length), bytes]);
};
const encode = (source, destination, namespace, text) => {
  const message = Buffer.concat([
    Buffer.from([8, 0]), field(2, source), field(3, destination), field(4, namespace), Buffer.from([40, 0]), field(6, text),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(message.length);
  return Buffer.concat([size, message]);
};
const decode = (message) => {
  const fields = {};
  let at = 0;
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = message[at];
      at += 1;
      value |= (byte & 127) << shift;
      if (byte < 128) return value >>> 0;
    }
  };
  while (at < message.length) {
    const key = number();
    if ((key & 7) === 0) fields[key >> 3] = number();
    else {
      const size = number();
      fields[key >> 3] = message.toString('utf8', at, at + size);
      at += size;
    }
  }
  return { namespace: fields[4], text: fields[6] };
};

class Session extends EventEmitter {
  handle = `cast-${crypto.randomUUID()}`;
  me = `client-${Math.floor(Math.random() * 1e6)}`;
  volume = { level: 1, muted: false };
  requestId = 0;
  app;
  ended = false;

  constructor(receiver, appId) {
    super();
    this.receiver = receiver;
    this.appId = appId;
  }

  snapshot() {
    return {
      handle: this.handle,
      sessionId: this.app?.sessionId ?? '',
      appId: this.appId,
      displayName: this.app?.displayName ?? this.receiver.name,
      status: this.app && !this.ended ? 'connected' : 'disconnected',
      statusText: this.app?.statusText ?? null,
      namespaces: this.app?.namespaces ?? [],
      receiver: { name: this.receiver.name, volume: this.volume },
    };
  }

  write(source, destination, namespace, data) {
    if (!this.ended) this.socket.write(encode(source, destination, namespace, typeof data === 'string' ? data : JSON.stringify(data)));
  }

  ask(data) { // the receiver itself, not the app on it
    this.requestId += 1;
    this.write('sender-0', 'receiver-0', `${NS}receiver`, { ...data, requestId: this.requestId });
  }

  send(namespace, text) {
    if (!this.app || this.ended) throw new Error('Not connected to the cast device');
    this.write(this.me, this.app.transportId, namespace, text);
  }

  connect() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.end('The cast device did not answer'), 12000);
      this.once('end', (reason) => { clearTimeout(timer); reject(new Error(reason)); });
      this.once('ready', () => { clearTimeout(timer); resolve(); });
      // Cast devices use certificates of their own, which no public authority signs.
      this.socket = tls.connect({ host: this.receiver.host, port: this.receiver.port, rejectUnauthorized: false }, () => {
        this.write('sender-0', 'receiver-0', `${NS}tp.connection`, { type: 'CONNECT' });
        this.ask({ type: 'LAUNCH', appId: this.appId });
        this.lastPong = Date.now();
        this.heartbeat = setInterval(() => {
          if (Date.now() - this.lastPong > 15000) this.end('The cast device stopped answering');
          this.write('sender-0', 'receiver-0', `${NS}tp.heartbeat`, { type: 'PING' });
        }, 5000);
      });
      this.socket.on('error', (error) => this.end(error.message));
      this.socket.on('close', () => this.end('The cast device closed the connection'));
      let waiting = Buffer.alloc(0);
      this.socket.on('data', (data) => {
        waiting = Buffer.concat([waiting, data]);
        while (waiting.length >= 4 && waiting.length >= 4 + waiting.readUInt32BE(0)) {
          const end = 4 + waiting.readUInt32BE(0);
          const message = decode(waiting.subarray(4, end));
          waiting = waiting.subarray(end);
          this.receive(message);
        }
      });
    });
  }

  receive({ namespace, text }) {
    if (!text) return;
    if (namespace !== `${NS}receiver` && !namespace.startsWith(`${NS}tp.`)) {
      this.emit('message', namespace, text);
      return;
    }
    const data = JSON.parse(text);
    if (namespace === `${NS}tp.heartbeat`) {
      this.lastPong = Date.now();
      if (data.type === 'PING') this.write('sender-0', 'receiver-0', namespace, { type: 'PONG' });
    }
    if (data.type === 'LAUNCH_ERROR') this.end(`The cast device could not start YouTube Music (${data.reason})`);
    if (data.type !== 'RECEIVER_STATUS') return;
    this.volume = { level: data.status.volume?.level ?? this.volume.level, muted: data.status.volume?.muted ?? this.volume.muted };
    const app = data.status.applications?.find(({ appId }) => appId === this.appId);
    if (!app) { // another app may still be closing while ours starts
      if (this.app) this.end('Stopped');
      return;
    }
    const first = !this.app && app.transportId;
    if (this.app || first) this.app = app;
    if (first) {
      this.write(this.me, app.transportId, `${NS}tp.connection`, { type: 'CONNECT' });
      this.emit('ready');
    } else if (this.app) this.emit('update');
  }

  end(reason) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.heartbeat);
    this.socket?.destroy();
    this.emit('end', reason);
  }
}

// ---- The page's side of it, see the bridge in preload.cjs ----

const sessions = new Map();

const choose = async (window) => {
  if (!receivers.size) await new Promise((resolve) => setTimeout(resolve, 1500));
  const found = [...receivers.values()].slice(0, 20);
  if (found.length === 1) return found[0];
  const { response } = await dialog.showMessageBox(window, found.length
    ? { type: 'question', title: TITLE, message: 'Where do you want to play?', buttons: [...found.map(({ name }) => name), 'Cancel'], cancelId: found.length }
    : { type: 'info', title: TITLE, message: 'No cast device found', detail: 'Check that it is on, and on the same network as this PC.', buttons: ['OK'] });
  return found[response];
};

const actions = {
  async connect(contents, { appId }) {
    if (!/^[A-Z0-9]{8}$/.test(appId)) throw new Error('Unknown cast app');
    discover();
    const receiver = await choose(BrowserWindow.fromWebContents(contents));
    if (!receiver) return null;
    const session = new Session(receiver, appId);
    const tell = (event) => { if (!contents.isDestroyed()) contents.send('pear-cast-event', { handle: session.handle, ...event }); };
    session.on('update', () => tell({ type: 'update', snapshot: session.snapshot() }));
    session.on('message', (namespace, data) => tell({ type: 'message', namespace, data }));
    session.on('end', () => { sessions.delete(session.handle); tell({ type: 'stopped' }); });
    sessions.set(session.handle, session);
    await session.connect();
    return session.snapshot();
  },
  send: (_contents, { session, namespace, data }) => session.send(namespace, data),
  volume: (_contents, { session, level }) => session.ask({ type: 'SET_VOLUME', volume: { level: Math.max(0, Math.min(1, Number(level))) } }),
  mute: (_contents, { session, muted }) => session.ask({ type: 'SET_VOLUME', volume: { muted: !!muted } }),
  leave: (_contents, { session }) => session.end('Left'),
  stop: (_contents, { session }) => session.ask({ type: 'STOP', sessionId: session.app?.sessionId }),
  async confirmStop(contents, { session }) {
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(contents), {
      type: 'question', title: TITLE, message: `Playing on ${session.receiver.name}`, buttons: ['Stop casting', 'Cancel'], cancelId: 1,
    });
    return response === 0;
  },
};

export const startCast = () => {
  discover();
  ipcMain.handle('pear-cast', (event, action, request = {}) => {
    if (new URL(event.senderFrame.url).origin !== 'https://music.youtube.com' || !Object.hasOwn(actions, action)) throw new Error('Not allowed');
    const session = sessions.get(request.handle);
    if (action !== 'connect' && !session) throw new Error('Not casting any more');
    return actions[action](event.sender, { ...request, session });
  });
  return () => [...receivers.values()].map(({ name }) => name);
};
