// =============================================================
//  SKULLGIRLS MOBILE - Servidor Privado 9.1.0
//  Cuentas con correo + contraseña (D1)
//  Deploy: catt.tolecatt.workers.dev
// =============================================================

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-SG-Version',
};

const SALT = 'catt-sg-910';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function ok(extra = {}) { return json({ ok: true, ...extra }); }
function err(msg, status = 400) { return json({ ok: false, error: msg }, status); }

// ---------- Password hashing (PBKDF2) ----------
async function hashPassword(password) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(SALT), iterations: 100000, hash: 'SHA-256' },
    keyMaterial, 256
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

function randomToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a));
}

async function authUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  const token = h.replace('Bearer ', '');
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.handle FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.token = ?`
  ).bind(token).first();
  return row || null;
}

async function uid(request, env) {
  const u = await authUser(request, env);
  return u ? u.id : 'guest-default';
}

// =============================================================
//  ROUTER
// =============================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/+|\/+$/g, '');
    const method = request.method;

    if (method === 'OPTIONS') return new Response(null, { headers: JSON_HEADERS });
    if (path === '') return serveWeb(request, env);

    // AUTENTICACIÓN
    if (path === 'register') return handleRegister(request, env);
    if (path === 'login')    return handleLogin(request, env);
    if (path === 'logout')   return handleLogout(request, env);
    if (path === 'me')       return handleMe(request, env);

    // ENTRADA
    if (path === 'ping')                   return ok({ server: 'catt-sg-9.1.0', time: Date.now() });
    if (path === 'Google/global_settings') return ok({ region: 'US', maintenance: false });
    if (path.startsWith('authenticate/'))  return handleGuestAuth(request, env);
    if (path === 'deviceRegistration')     return ok({ device_id: 'catt-' + Math.random().toString(36).slice(2, 10) });
    if (path === 'user/postLogin/updates') return ok({ updates: [] });
    if (path === 'user/updates')           return ok({ updates: [] });
    if (path === 'user/helpshift/identity-token')
      return ok({ token: 'helpshift-' + Date.now() });

    // CUENTA
    if (path === 'user/collection')  return handleCollection(request, env);
    if (path === 'user/team')        return ok({ team: null });
    if (path === 'user/equip')       return ok({ equipped: [] });
    if (path === 'user/handle')      return handleHandle(request, env);
    if (path === 'user/tutorial')    return ok({ completed: true, step: 99 });
    if (path === 'user/cosmetics')   return handleCosmetics(request, env);
    if (path.startsWith('user/avatar/')) return ok({ avatar: 'default' });
    if (path === 'achievements')     return handleAchievements(request, env);

    // PERSONAJES
    let m = path.match(/^character\/(\d+)\/skilltree\/buy\/(.+)$/);
    if (m) return handleSkillBuy(request, env, m[1], m[2]);
    m = path.match(/^character\/(\d+)\/skilltree\/buyAll$/);
    if (m) return handleSkillBuyAll(request, env, m[1]);
    m = path.match(/^character\/(\d+)\/skilltree\/evolve$/);
    if (m) return handleEvolve(request, env, m[1]);

    // PELEAS E HISTORIA
    if (path === 'fight') return handleFightStart(request, env);
    m = path.match(/^fight\/(\w+)\/end$/);
    if (m) return handleFightEnd(request, env, m[1]);
    if (path === 'acts/campaign') return ok({ acts: [] });
    if (path === 'acts/progress') return ok({ progress: {} });
    if (path === 'events/US')     return ok({ events: [] });

    // TIENDA
    if (path === 'store/gachas/US') return handleGachaList(request, env);
    m = path.match(/^user\/gacha\/open\/(\w+)$/);
    if (m) return handleGachaOpen(request, env, m[1]);
    if (path === 'user/premiereGachaPity')  return ok({ pity: 0, max: 50 });
    if (path === 'user/headlinerGachaPity') return ok({ pity: 0, max: 80 });
    if (path === 'offers/US')     return ok({ offers: [] });
    if (path === 'directPurchase') return ok({ receipt: 'catt-' + Date.now(), success: true });
    if (path === 'ads/info')      return ok({ ad: null });
    if (path === 'battlePass')    return ok({ tier: 0, claimed: [] });

    // CHAT
    if (path === 'chat/info') return ok({ channels: [] });
    if (path === 'chat/pubnub/accessToken')
      return ok({ token: 'pubnub-catt', expires: Date.now() + 3600000 });

    return ok({ _unhandled: path });
  },
};

// 
=============================================================
//  AUTH
// =============================================================
async function handleRegister(request, env) {
  const body = await request.json().catch(() => ({}));
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const handle = (body.handle || email.split('@')[0] || 'player').slice(0, 16);

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err('Email inválido', 422);
  if (password.length < 6) return err('La contraseña debe tener al menos 6 caracteres', 422);

  const exists = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (exists) return err('Ese email ya está registrado', 409);

  const id = randomToken();
  const hash = await hashPassword(password);

  await env.DB.prepare(
    `INSERT INTO users (id, email, handle, password_hash) VALUES (?, ?, ?, ?)`
  ).bind(id, email, handle, hash).run();

  const token = randomToken();
  await env.DB.prepare(`INSERT INTO sessions (token, user_id) VALUES (?, ?)`).bind(token, id).run();

  return ok({ token, user: { id, handle, email, level: 1, xp: 0, coins: 100000, gems: 100000 } });
}

async function handleLogin(request, env) {
  const body = await request.json().catch(() => ({}));
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';

  const user = await env.DB.prepare(`SELECT * FROM users WHERE email = ?`).bind(email).first();
  if (!user) return err('Cuenta no encontrada', 404);

  const hash = await hashPassword(password);
  if (hash !== user.password_hash) return err('Contraseña incorrecta', 401);

  const token = randomToken();
  await env.DB.prepare(`INSERT INTO sessions (token, user_id) VALUES (?, ?)`).bind(token, user.id).run();
  await env.DB.prepare(`UPDATE users SET last_login = datetime('now') WHERE id = ?`).bind(user.id).run();

  return ok({ token, user: { id: user.id, handle: user.handle, email: user.email, level: 1, xp: 0, coins: 100000, gems: 100000 } });
}

async function handleLogout(request, env) {
  const h = request.headers.get('Authorization') || '';
  const token = h.replace('Bearer ', '');
  await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
  return ok();
}

async function handleMe(request, env) {
  const user = await authUser(request, env);
  if (!user) return err('No autenticado', 401);
  const full = await env.DB.prepare(`SELECT id, handle, email, created_at FROM users WHERE id = ?`).bind(user.id).first();
  return ok({ user: full });
}

async function handleGuestAuth(request, env) {
  const body = await request.json().catch(() => ({}));
  const guestKey = body.guest_id || body.id || 'guest-' + randomToken().slice(0, 8);

  await env.DB.prepare(
    `INSERT INTO users (id, guest_key, handle) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_login = datetime('now')`
  ).bind(guestKey, guestKey, 'Catt_' + guestKey.slice(0, 6)).run();

  const token = randomToken();
  await env.DB.prepare(`INSERT INTO sessions (token, user_id) VALUES (?, ?)`).bind(token, guestKey).run();

  return ok({ token, user: { id: guestKey, handle: 'Catt_' + guestKey.slice(0, 6), level: 1, coins: 100000, gems: 100000 } });
}

}

async function handleFightEnd(request, env, fightId) {
  const body = await request.json().catch(() => ({}));
  const won = body.won !== false;
  await env.DB.prepare(`UPDATE fights SET status = ?, result = ? WHERE id = ?`).bind(won ? 'won' : 'lost', won ? 1 : 0, fightId).run();
  return ok({ result: won ? 'victory' : 'defeat', rewards: { coins: 500, xp: 120, gems: won ? 10 : 0 } });
}

async function handleGachaList(request, env) {
  return ok({ gachas: [
    { id: 'premiere', name: 'Premiere Gacha', type: 'premiere', active: true },
    { id: 'headliner', name: 'Headliner Gacha', type: 'headliner', active: true },
    { id: 'standard', name: 'Standard', type: 'standard', active: true },
  ]});
}

async function handleGachaOpen(request, env, gachaId) {
  const id = await uid(request, env);
  const type = gachaId === 'headliner' ? 'headliner' : 'premiere';
  const maxPity = type === 'headliner' ? 80 : 50;

  const pityRow = await env.DB.prepare(`SELECT count FROM pity WHERE user_id = ? AND type = ?`).bind(id, type).first();
  let count = pityRow ? pityRow.count + 1 : 1;
  const isPityHit = count >= maxPity;
  if (isPityHit) count = 0;

  await env.DB.prepare(
    `INSERT INTO pity (user_id, type, count) VALUES (?, ?, ?)
     ON CONFLICT(user_id, type) DO UPDATE SET count = excluded.count`
  ).bind(id, type, count).run();

}

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// =============================================================
//  WEB PÚBLICA
// =============================================================
function serveWeb(request, env) {
  return new Response(
    `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Catt SG - Servidor Privado 9.1.0</title>
    <style>
      body{margin:0;font-family:system-ui,sans-serif;background:#0d0b1a;color:#fff;text-align:center}
      .wrap{max-width:520px;margin:0 auto;padding:40px 20px}
      h1{font-size:28px;background:linear-gradient(90deg,#ff2e97,#7b2eff);-webkit-background-clip:text;background-clip:text;color:transparent}
      .badge{display:inline-block;padding:6px 14px;border-radius:20px;background:#1e1a35;font-size:13px;margin:6px}
      .online{color:#3dff8b}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#3dff8b;margin-right:6px;animation:p 1.5s infinite}
      @keyframes p{50%{opacity:.3}}
      .box{background:#16122b;border:1px solid #2a2450;border-radius:12px;padding:18px;margin-top:20px;text-align:left}
      code{background:#0d0b1a;padding:2px 6px;border-radius:4px;color:#ff9ee0}
    </style></head><body><div class="wrap">
      <h1>Skullgirls Mobile</h1>
      <p><span class="badge online"><span class="dot"></span>Servidor Privado Online</span></p>
      <p><span class="badge">Versión 9.1.0</span><span class="badge">Región US</span><span class="badge">Cuentas con email</span></p>
      <div class="box">
        <strong>API de cuenta:</strong><br>
        <code>/register</code> · <code>/login</code> · <code>/logout</code> · <code>/me</code><br><br>
        <strong>Base:</strong> <code>https://catt.tolecatt.workers.dev</code><br>
        <strong>Database:</strong> Cloudflare D1 (cuentas persistentes)
      </div>
    </div></body></html>`,
    { headers: { 'Content-Type': 'text/html' } }
  );
}
