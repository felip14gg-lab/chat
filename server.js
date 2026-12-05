const express = require("express");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Só a pasta "public" é servida (antes, server.js e dados ficavam expostos).
app.use(express.static(path.join(__dirname, "public")));

// ---------- "Banco de dados" em arquivo JSON ----------
const FILE = path.join(__dirname, "data.json");
let db = { users: {}, groups: {} };
try { db = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
let timer;
const save = () => {
  clearTimeout(timer);
  timer = setTimeout(() => fs.writeFile(FILE, JSON.stringify(db), () => {}), 500);
};

const online = new Map(); // userId -> Set<socket>
const calls = new Map();  // callId -> { allowed:[userId], members:Map<socketId,userId> }
const MAX_CALL = 6;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const newId = () => {
  let id;
  do id = Array.from(crypto.randomBytes(6), b => ALPHABET[b % ALPHABET.length]).join("");
  while (db.users[id]);
  return id;
};
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);

const pub = u => ({ id: u.id, name: u.name, avatar: u.avatar, bio: u.bio, online: online.has(u.id) });
const emitTo = (uid, ev, d) => online.get(uid)?.forEach(s => s.emit(ev, d));
const groupsOf = uid => Object.values(db.groups).filter(g => g.members.includes(uid));

function state(u) {
  const get = ids => ids.map(i => db.users[i]).filter(Boolean).map(pub);
  return {
    me: pub(u),
    friends: get(u.friends),
    requests: get(u.requests),
    groups: groupsOf(u.id).map(g => ({ id: g.id, name: g.name, owner: g.owner, members: get(g.members) })),
  };
}
const push = uid => { const u = db.users[uid]; if (u) emitTo(uid, "state", state(u)); };
const related = u => new Set([u.id, ...u.friends, ...groupsOf(u.id).flatMap(g => g.members)]);
const pushRelated = u => related(u).forEach(push);

io.on("connection", socket => {
  let u = null;
  const on = (ev, fn) => socket.on(ev, d => {
    try { if (u || ev === "auth") fn(d && typeof d === "object" ? d : {}); }
    catch (e) { console.error(ev, e); }
  });
  const toast = m => socket.emit("toast", m);

  on("auth", ({ token }) => {
    u = Object.values(db.users).find(x => x.token === token);
    if (!u) {
      const id = newId();
      u = db.users[id] = {
        id, token: crypto.randomBytes(24).toString("hex"),
        name: "Usuário " + id.slice(0, 3), avatar: "🦄", bio: "", friends: [], requests: [],
      };
      save();
    }
    socket.data.uid = u.id;
    if (!online.has(u.id)) online.set(u.id, new Set());
    online.get(u.id).add(socket);
    socket.emit("auth-ok", { token: u.token });
    pushRelated(u);
  });

  on("profile", ({ name, bio, avatar }) => {
    u.name = clean(name, 24) || u.name;
    u.bio = clean(bio, 80);
    u.avatar = clean(avatar, 8) || u.avatar;
    save(); pushRelated(u);
  });

  const befriend = (a, b) => {
    a.requests = a.requests.filter(x => x !== b.id);
    b.requests = b.requests.filter(x => x !== a.id);
    if (!a.friends.includes(b.id)) a.friends.push(b.id);
    if (!b.friends.includes(a.id)) b.friends.push(a.id);
    save(); push(a.id); push(b.id);
  };

  on("friend-add", ({ id }) => {
    id = clean(id, 12).toUpperCase().replace(/^#/, "");
    const t = db.users[id];
    if (!t || t === u) return toast("ID não encontrado. Confira e tente de novo.");
    if (u.friends.includes(id)) return toast(t.name + " já é seu amigo.");
    if (u.requests.includes(id)) return befriend(u, t); // ele já tinha pedido
    if (!t.requests.includes(u.id)) t.requests.push(u.id);
    save(); push(t.id);
    toast("Pedido enviado para " + t.name + ".");
  });
  on("friend-accept", ({ id }) => {
    const t = db.users[id];
    if (t && u.requests.includes(id)) befriend(u, t);
  });
  on("friend-decline", ({ id }) => {
    u.requests = u.requests.filter(x => x !== id); save(); push(u.id);
  });
  on("friend-remove", ({ id }) => {
    const t = db.users[id];
    u.friends = u.friends.filter(x => x !== id);
    if (t) t.friends = t.friends.filter(x => x !== u.id);
    save(); push(u.id); push(id);
  });

  on("group-create", ({ name, members }) => {
    const list = [...new Set(Array.isArray(members) ? members : [])]
      .filter(i => u.friends.includes(i)).slice(0, MAX_CALL - 1);
    name = clean(name, 24);
    if (!name || !list.length) return toast("Dê um nome ao grupo e escolha ao menos um amigo.");
    const id = crypto.randomBytes(6).toString("hex");
    db.groups[id] = { id, name, owner: u.id, members: [u.id, ...list] };
    save(); db.groups[id].members.forEach(push);
  });
  on("group-leave", ({ id }) => {
    const g = db.groups[id];
    if (!g || !g.members.includes(u.id)) return;
    g.members = g.members.filter(x => x !== u.id);
    if (!g.members.length) delete db.groups[id];
    save(); push(u.id); g.members.forEach(push);
  });

  // ---------- Chamadas ----------
  on("call-start", ({ type, id }) => {
    let allowed, label = null;
    if (type === "user" && u.friends.includes(id)) allowed = [u.id, id];
    else if (type === "group" && db.groups[id]?.members.includes(u.id)) {
      allowed = db.groups[id].members; label = db.groups[id].name;
    } else return toast("Não foi possível iniciar a chamada.");
    const callId = crypto.randomBytes(8).toString("hex");
    calls.set(callId, { allowed, members: new Map() });
    socket.emit("call-created", { callId });
    allowed.filter(x => x !== u.id).forEach(x => emitTo(x, "incoming", { callId, from: pub(u), label }));
    setTimeout(() => { // chamada que ninguém entrou
      const c = calls.get(callId);
      if (c && !c.members.size) endCall(callId);
    }, 60000);
  });

  on("call-join", ({ callId }) => {
    const c = calls.get(callId);
    if (!c) return socket.emit("call-error", "Essa chamada já terminou.");
    if (!c.allowed.includes(u.id)) return socket.emit("call-error", "Você não foi convidado.");
    if (c.members.size >= MAX_CALL) return socket.emit("call-error", "A chamada está cheia.");
    leaveCall(socket);
    const peers = [...c.members].map(([sid, uid]) => ({ sid, user: pub(db.users[uid]) }));
    socket.emit("call-peers", peers);
    socket.to(callId).emit("peer-joined", { sid: socket.id, user: pub(u) });
    socket.join(callId);
    socket.data.call = callId;
    c.members.set(socket.id, u.id);
  });

  on("signal", ({ to, signal }) => {
    const c = calls.get(socket.data.call);
    if (c && signal && c.members.has(to)) io.to(to).emit("signal", { from: socket.id, signal });
  });

  on("call-leave", () => leaveCall(socket));

  socket.on("disconnect", () => {
    leaveCall(socket);
    if (!u) return;
    const set = online.get(u.id);
    set?.delete(socket);
    if (set && !set.size) { online.delete(u.id); pushRelated(u); }
  });
});

function endCall(id) {
  const c = calls.get(id);
  if (!c) return;
  calls.delete(id);
  c.allowed.forEach(x => emitTo(x, "call-ended", { callId: id }));
}

function leaveCall(socket) {
  const id = socket.data.call;
  if (!id) return;
  socket.data.call = null;
  socket.leave(id);
  const c = calls.get(id);
  if (!c) return;
  c.members.delete(socket.id);
  socket.to(id).emit("peer-left", { sid: socket.id });
  if (!c.members.size) endCall(id);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Violet Call disponível na porta ${PORT}`);
  console.log(`Teste local: http://localhost:${PORT}`);
});
