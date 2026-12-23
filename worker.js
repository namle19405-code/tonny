import page from './index.html';

const MAX = 20, TICK = 0.1, G = 28, EDGE = 84, TRAFFIC = 16, PEDS = 30;
const DIRS = [[0,1],[1,0],[0,-1],[-1,0]];
const clean = (s, n) => String(typeof s === 'string' ? s : '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const num = (v, lim) => Math.max(-lim, Math.min(lim, Number(v) || 0));
const rnd = n => Math.floor(Math.random() * n);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const road = v => Math.max(-EDGE, Math.min(EDGE, Math.round(v / G) * G));
// Toa nha nam giua cac o pho
const inBlock = (x, z) => [x, z].every(v => Math.abs((((v % G) + G) % G) - G / 2) < 7.6);
const send = (ws, data) => { if (ws.readyState === 1) ws.send(JSON.stringify(data)); };
const broadcast = (room, data) => { for (const p of room.players.values()) send(p.ws, data); };

// Doi tuong di theo luoi duong: (cx,cz) la tim duong, (x,z) la vi tri lech sang lan phai
function walker(lane) {
  const d = rnd(4), line = (rnd(7) - 3) * G, t = (Math.random() - .5) * EDGE * 1.8;
  const w = { d, lane, cx: d % 2 ? t : line, cz: d % 2 ? line : t, h: 0 };
  place(w); return w;
}
function place(w) {
  const [dx, dz] = DIRS[w.d];
  w.x = w.cx - dz * w.lane; w.z = w.cz + dx * w.lane; w.h = Math.atan2(dx, dz);
}
function follow(w, step, target) {
  const [dx, dz] = DIRS[w.d];
  const along = dx ? w.cx : w.cz, sign = dx || dz;
  const next = (Math.floor(along * sign / G + 1e-6) + 1) * G * sign;
  if (Math.abs(next - along) > step) { w.cx += dx * step; w.cz += dz * step; }
  else {
    if (dx) w.cx = next; else w.cz = next;
    let opts = [0,1,2,3].filter(i => Math.abs(w.cx + DIRS[i][0] * G) <= EDGE && Math.abs(w.cz + DIRS[i][1] * G) <= EDGE);
    const noBack = opts.filter(i => i !== (w.d + 2) % 4);
    if (target) {
      const score = i => Math.hypot(w.cx + DIRS[i][0] * G - target.x, w.cz + DIRS[i][1] * G - target.z);
      w.d = opts.sort((a, b) => score(a) - score(b))[0];
    } else w.d = (noBack.length ? noBack : opts)[rnd((noBack.length || opts.length))];
    w.cx += DIRS[w.d][0] * .01; w.cz += DIRS[w.d][1] * .01;
  }
  place(w);
}
function rejoin(w) {
  if (Math.abs(w.x - road(w.x)) < Math.abs(w.z - road(w.z))) { w.cx = road(w.x); w.cz = num(w.z, EDGE); w.d = w.z > 0 ? 2 : 0; }
  else { w.cz = road(w.z); w.cx = num(w.x, EDGE); w.d = w.x > 0 ? 3 : 1; }
}

function addCar(room, kind, props) {
  const id = ++room.seq;
  room.cars.set(id, { id, kind, driver: null, color: rnd(5), ...props });
  return room.cars.get(id);
}
function newRoom(code) {
  const room = { code, players: new Map(), cars: new Map(), peds: [], seq: 0 };
  for (let i = 0; i < TRAFFIC; i++) addCar(room, 'ai', walker(2.2));
  for (let i = 0; i < 24; i++) {
    const line = (rnd(7) - 3) * G, t = (rnd(6) - 3) * G + 14 + (Math.random() - .5) * 8, side = Math.random() < .5 ? 3.6 : -3.6;
    addCar(room, 'parked', i % 2 ? { x: line + side, z: t, h: 0 } : { x: t, z: line + side, h: Math.PI / 2 });
  }
  addCar(room, 'parked', { x: 3.6, z: 14, h: 0 });
  for (let i = 0; i < PEDS; i++) room.peds.push({ id: i, down: 0, ...walker(5.6) });
  return room;
}
function crime(room, p, stars) {
  p.wanted = Math.min(5, p.wanted + stars); p.calm = 0;
}
function release(room, p) {
  const car = room.cars.get(p.car);
  if (car) car.driver = null;
  p.car = 0; p.speed = 0;
}
function update(room) {
  const players = [...room.players.values()];
  const cars = [...room.cars.values()];
  // Giao thong AI: dung khi co vat can phia truoc (toi da 4 giay de tranh ket)
  for (const c of cars) if (c.kind === 'ai') {
    const fx = Math.sin(c.h), fz = Math.cos(c.h);
    const blocked = [...cars, ...players.filter(p => !p.car)].some(o => {
      if (o === c) return false;
      const ahead = (o.x - c.x) * fx + (o.z - c.z) * fz, side = Math.abs((o.x - c.x) * fz - (o.z - c.z) * fx);
      return ahead > .5 && ahead < 6 && side < 1.5;
    });
    c.wait = blocked ? (c.wait || 0) + TICK : 0;
    if (!blocked || c.wait > 4) follow(c, 8 * TICK);
  }
  for (const n of room.peds) {
    if (n.down > 0) { n.down -= TICK; continue; }
    follow(n, 1.6 * TICK);
    for (const p of players) if (p.car && Math.abs(p.speed) > 4 && dist(p, n) < 1.9) {
      n.down = 5; crime(room, p, 1); send(p.ws, { type: 'msg', text: 'Bạn đã tông người đi bộ!' }); break;
    }
  }
  // Canh sat
  const wanted = players.filter(p => p.wanted > 0);
  const need = Math.min(8, wanted.reduce((s, p) => s + Math.min(p.wanted, 4), 0));
  let cops = cars.filter(c => c.kind === 'cop' && !c.driver);
  if (cops.length < need && wanted.length) {
    const w = walker(2.2);
    if (wanted.every(p => dist(w, p) > 35)) cops.push(addCar(room, 'cop', w));
  }
  while (cops.length > need) room.cars.delete(cops.pop().id);
  for (const c of cops) {
    const t = wanted.reduce((a, b) => (!a || dist(c, b) < dist(c, a) ? b : a), null); if (!t) continue;
    const d = dist(c, t), step = (9 + t.wanted) * TICK;
    if (d < 2.8) continue;
    const nx = c.x + (t.x - c.x) / d * step, nz = c.z + (t.z - c.z) / d * step;
    if (d < 20 && !inBlock(nx, nz)) { c.h = Math.atan2(t.x - c.x, t.z - c.z); c.x = nx; c.z = nz; c.off = true; }
    else { if (c.off) { rejoin(c); c.off = false; } follow(c, step, t); }
  }
  for (const p of players) {
    if (!p.wanted) { p.arrest = 0; continue; }
    const near = cops.length ? Math.min(...cops.map(c => dist(c, p))) : Infinity;
    p.calm = near > 30 ? p.calm + TICK : 0;
    if (p.calm > 15) { p.wanted--; p.calm = 0; }
    p.arrest = near < 4 && Math.abs(p.speed) < 2 ? p.arrest + TICK : 0;
    if (p.arrest > 2.5) {
      release(room, p); p.wanted = 0; p.arrest = 0; p.x = 5.6; p.z = 5.6; p.seq++;
      send(p.ws, { type: 'reset', x: p.x, z: p.z, seq: p.seq, text: 'Bạn đã bị bắt!' });
    }
  }
  // Bo sung xe cho giao thong, don bot xe bo hoang
  const all = [...room.cars.values()];
  if (all.filter(c => c.kind === 'ai').length < TRAFFIC) {
    const w = walker(2.2);
    if (players.every(p => dist(w, p) > 40)) addCar(room, 'ai', w);
  }
  if (all.length > 60) {
    const old = all.find(c => c.kind === 'left' && !c.driver && players.every(p => dist(c, p) > 40));
    if (old) room.cars.delete(old.id);
  }
}
const r1 = v => Math.round(v * 100) / 100;
const snapshot = room => ({
  type: 'snap',
  p: [...room.players.values()].map(p => [p.id, p.name, r1(p.x), r1(p.z), r1(p.h), p.car, p.wanted]),
  c: [...room.cars.values()].map(c => [c.id, r1(c.x), r1(c.z), r1(c.h), c.kind, c.color]),
  n: room.peds.map(n => [r1(n.x), r1(n.z), r1(n.h), n.down > 0 ? 1 : 0]),
});

// Moi phong choi la mot Durable Object rieng
export class Room {
  constructor() { this.room = null; this.timer = null; }
  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const ws = server;
    ws.id = crypto.randomUUID(); ws.joined = false;
    ws.addEventListener('message', e => { try { this.onMessage(ws, e.data); } catch (err) { console.log(err.stack); } });
    const bye = () => this.leave(ws);
    ws.addEventListener('close', bye); ws.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: client });
  }
  leave(ws) {
    const room = this.room; if (!room || !ws.joined) return;
    const p = room.players.get(ws.id); if (p) release(room, p);
    room.players.delete(ws.id); ws.joined = false;
    if (!room.players.size) { clearInterval(this.timer); this.timer = null; this.room = null; }
  }
  onMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'create' || msg.type === 'join') {
      if (ws.joined) return;
      const code = clean(msg.code, 8).toUpperCase();
      if (!this.room) {
        if (msg.type === 'join') return send(ws, { type: 'error', message: 'Không tìm thấy phòng. Kiểm tra lại mã phòng.' });
        this.room = newRoom(code);
        this.timer = setInterval(() => { update(this.room); broadcast(this.room, snapshot(this.room)); }, TICK * 1000);
      }
      if (this.room.players.size >= MAX) return send(ws, { type: 'error', message: 'Phòng đã đủ 20 người.' });
      const p = { id: ws.id, ws, name: clean(msg.name, 18) || 'Đặc vụ', x: 5.6, z: 5.6, h: 0, speed: 0, car: 0, wanted: 0, calm: 0, arrest: 0, seq: 0 };
      this.room.players.set(ws.id, p); ws.joined = true;
      return send(ws, { type: 'joined', id: ws.id, code, x: p.x, z: p.z });
    }
    const room = this.room; if (!room) return;
    const p = room.players.get(ws.id); if (!p) return;
    if (msg.type === 'move') {
      if (msg.seq !== p.seq || (msg.car || 0) !== p.car) return; // goi tin cu
      p.x = num(msg.x, 105); p.z = num(msg.z, 105); p.h = num(msg.h, 1e4); p.speed = num(msg.speed, 22);
      const car = room.cars.get(p.car);
      if (car) { car.x = p.x; car.z = p.z; car.h = p.h; }
    } else if (msg.type === 'use') {
      if (p.car) { release(room, p); return send(ws, { type: 'car', id: 0 }); }
      const car = [...room.cars.values()].filter(c => !c.driver && dist(c, p) < 4).sort((a, b) => dist(a, p) - dist(b, p))[0];
      if (!car) return;
      if (car.kind === 'ai') crime(room, p, 1);
      if (car.kind === 'cop') crime(room, p, 2);
      car.kind = 'left'; car.driver = p.id; p.car = car.id; p.x = car.x; p.z = car.z; p.h = car.h;
      send(ws, { type: 'car', id: car.id, x: car.x, z: car.z, h: car.h });
    } else if (msg.type === 'chat') {
      const text = clean(msg.text, 120);
      if (text) broadcast(room, { type: 'chat', name: p.name, text });
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Upgrade Required', { status: 426 });
      const code = (url.searchParams.get('room') || '').toUpperCase().slice(0, 8);
      if (!code) return new Response('Thiếu mã phòng', { status: 400 });
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
  },
};
