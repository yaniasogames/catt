// Todo en la nube. Secretos: ADMIN, INVITACION. Base D1: DB
const PAGINA = `<!doctype html><meta name="viewport" content="width=device-width">
<h3>Cuenta del juego</h3>
<form method="post" action="/cuenta">
<p><input name="correo" type="email" placeholder="Correo" required></p>
<p><input name="clave" type="password" placeholder="Contraseña (8+)" minlength="8" required></p>
<p><input name="invitacion" placeholder="Código (solo para registrarte)"></p>
<button name="accion" value="entrar">Entrar</button>
<button name="accion" value="crear">Crear cuenta</button>
</form>`;

const texto = (t, status = 200) =>
  new Response(t, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");

async function cifrar(clave, sal) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(clave), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(sal), iterations: 50000 }, k, 256));
}

async function cuenta(req, env, ip) {
  const f = await req.formData();
  const correo = String(f.get("correo") || "").trim().toLowerCase();
  const clave = String(f.get("clave") || "");
  if (!correo || clave.length < 8 || clave.length > 100) return texto("Datos no válidos", 400);

  if (f.get("accion") === "crear") {
    if (f.get("invitacion") !== env.INVITACION) return texto("Código incorrecto", 403);
    const sal = crypto.randomUUID();
    try {
      // El CHECK de la tabla impide una cuenta número 11
      await env.DB.prepare(
        "INSERT INTO usuarios (n, correo, sal, hash) SELECT COALESCE(MAX(n),0)+1, ?, ?, ? FROM usuarios"
      ).bind(correo, sal, await cifrar(clave, sal)).run();
    } catch {
      return texto("No se pudo: el correo ya existe o ya hay 10 cuentas", 409);
    }
  }

  const u = await env.DB.prepare("SELECT * FROM usuarios WHERE correo = ?").bind(correo).first();
  if (!u) return texto("Correo o contraseña incorrectos", 403);
  if (u.bloqueado > Date.now()) return texto("Demasiados intentos, espera 15 minutos", 429);
  if (await cifrar(clave, u.sal) !== u.hash) {
    const fallos = u.fallos + 1;
    await env.DB.prepare("UPDATE usuarios SET fallos = ?, bloqueado = ? WHERE n = ?")
      .bind(fallos % 5, fallos >= 5 ? Date.now() + 900000 : 0, u.n).run();
    return texto("Correo o contraseña incorrectos", 403);
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE usuarios SET ip = NULL WHERE ip = ?").bind(ip),
    env.DB.prepare("UPDATE usuarios SET ip = ?, fallos = 0 WHERE n = ?").bind(ip, u.n),
  ]);
  return texto("Listo. Ya puedes abrir el juego.");
}

// ---------- datos del juego ----------
const VIDA = 3000, ATAQUE = 300;   // dificultad de la CPU
const NIVEL = 28, DIA = 86400000;
const INICIALES = ["Marie_B_", "Annie_B_", "BlackDahlia_B_"];
const BATTLE_PASS = "8a79903e-aa53-4414-bf14-bf073e1b435d";
let cache;
async function datos(env) {
  if (!cache) {
    const f = await env.DB.prepare("SELECT json FROM datos WHERE id = 1").first();
    if (f) cache = JSON.parse(f.json);
  }
  return cache;
}

const azar = (l, n) => {
  const c = [...l], r = [];
  while (c.length && r.length < n) r.push(...c.splice(Math.floor(Math.random() * c.length), 1));
  return r;
};
const nuevoEstado = e => Object.assign({ equipo: ["c1", "c2", "c3"], nombre: null, avatar: "",
  habilidades: {}, equipados: {}, ganadas: [], partida: null, eventos: {}, evento: null,
  arcade: false, reino: [] }, e);
const movimiento = (id, guid) => ({ id, moveGuid: guid, evolution: id[0] === "a" ? 19 : 14,
  moveStatInstances: [], isNew: false, isLocked: false });
const moves = D => D.movimientos.map(([i, g]) => movimiento(i, g));
const assists = D => D.invitadas.map(([i, g]) => ({ ...movimiento(i, g), isShiny: false }));

function personajes(D, s) {
  const orden = Object.entries(D.nombres).sort((a, b) => a[1].localeCompare(b[1]));
  return INICIALES.map((pre, i) => {
    const id = "c" + (i + 1), e = s.equipados[id] || {};
    const c = { id, variantGuid: orden.find(([, n]) => n.startsWith(pre))[0], tier: 0,
      experience: 0, floatLevel: 1, attack: 100, lifebar: 1000, energy: 100,
      specialMoveIds: e.m || [], skillNodeGuids: s.habilidades[id] || [], prestigeAbilityLevel: 0,
      superAbilityLevels: [1, 1, 1], isNew: false, isLocked: false, isShiny: false,
      isUsedInDeployment: false };
    if (e.a) c.assistMoveInstanceId = e.a;
    return c;
  });
}

const rival = (guid, extra) => ({ guid, tier: 0, level: 1, lifebar: 1000, attack: 100,
  healthRemaining: 1, fighterScore: 100, isRandom: false, isShiny: false, specialMoveInstances: [],
  skillNodeGuids: [], superAbilityLevels: [], superAbilityActiveFeatureSet: 0,
  prestigeAbilityLevel: 0, ...extra });

function jefe(D, guid) {
  const l = (D.nombres[guid] || "").split("_")[0];
  const r = rival(guid, { tier: 3, level: 60, lifebar: VIDA, attack: ATAQUE, fighterScore: 20000,
    isShiny: true, skillNodeGuids: D.arbol, superAbilityLevels: [10, 10, 10],
    specialMoveInstances: azar(D.movimientos.filter(m => m[2] === l), 3).map(([i, g]) => movimiento(i, g)) });
  if (D.invitadas.length) r.assistMoveInstance = azar(assists(D), 1)[0];
  return r;
}

const pelea = (n, characters, extra) => ({ id: "f" + n, difficulty: 0, opponentId: "cpu",
  enemyName: "CPU", enemyIsDeveloper: false, winStreakIncrement: 0, defenseBonusCount: 0,
  enemyFighterFSMultiplierAddition: 0, characters, ...extra });

async function peleasPremiadas(D, env, s, yo) {
  const fuertes = D.diamantes.filter(g => D.catalogo.includes(g));
  const bolsa = fuertes.length >= 3 ? fuertes : D.catalogo;
  const peleas = [1, 2, 3].map(n => pelea(n, azar(bolsa, 3).map(g => jefe(D, g)),
    { difficulty: n - 1, opponentId: "cpu" + n, enemyName: "CPU " + n, winStreakIncrement: 1 }));
  if (!s.evento) return peleas;
  const { results } = await env.DB.prepare("SELECT n, estado FROM usuarios WHERE n != ?").bind(yo).all();
  let i = 0;
  for (const u of azar(results, 10)) {
    const o = nuevoEstado(JSON.parse(u.estado || "{}"));
    const mios = personajes(D, o), movs = moves(D), inv = assists(D);
    const equipo = (o.eventos[s.evento]?.equipo || []).map(id => mios.find(c => c.id === id)).filter(Boolean);
    if (!equipo.length || i >= 3) continue;
    const chars = equipo.slice(0, 3).map(c => rival(c.variantGuid, {
      skillNodeGuids: c.skillNodeGuids, superAbilityLevels: c.superAbilityLevels,
      specialMoveInstances: movs.filter(m => c.specialMoveIds.includes(m.id)),
      assistMoveInstance: inv.find(a => a.id === c.assistMoveInstanceId) }));
    Object.assign(peleas[i++], { opponentId: "local" + u.n, enemyName: o.nombre || "Jugador" + u.n, characters: chars });
  }
  return peleas;
}

function peleaHistoria(D, s, pedido) {
  for (const cap of D.actos[pedido.actGuid]?.chapters || []) {
    const m = cap.matches.find(x => x.guid === pedido.matchGuid);
    if (!m) continue;
    s.partida = m.guid;
    return { data: { fights: m.fights.map((_, i) => pelea(i + 1,
      azar(D.catalogo, 3).map(g => rival(g, { tier: 3, level: 60, lifebar: 1500, attack: 150 })))) } };
  }
  return {};
}

const evento = (s, guid) => s.eventos[guid] || (s.eventos[guid] = { equipo: [], racha: 0, puntos: 0 });
const base = (guid, id, ahora) => ({ guid, eventInstanceId: id, hasEntered: true,
  winStreakResetTime: ahora + DIA, startDate: ahora - DIA, endDate: ahora + 30 * DIA, rating: 1000,
  tier: 0, leaderboardActive: false, defenseHistory: [], wasEverFullyCompleted: false,
  hasUsedfreeRestoreStreak: false });

function listaEventos(D, s) {
  const ahora = Date.now();
  const activos = D.eventos.map((g, i) => {
    const e = evento(s, g);
    return { ...base(g, "ev" + (i + 1), ahora), type: "LeaderboardEvent", score: e.puntos,
      winStreak: e.racha, defenseTeamIds: e.equipo };
  });
  if (D.reinoEvento && D.reino.chapters.length) activos.push({ ...base(D.reinoEvento, "maze1", ahora),
    type: "Maze", score: 0, winStreak: 0, defenseTeamIds: [], actGuid: D.reino.guid,
    currentJunction: 0, claimedChapterRewards: false, mazeBossRewards: [] });
  return { data: { upcomingEvents: [], activeEvents: activos } };
}

function laberinto(D, s, n) {
  const partidas = D.reino.chapters[0]?.matches || [];
  return { data: { id: "mi1", userId: "local" + n, eventInstanceId: "maze1", healthRemaining: {},
    currentMapIndex: 0, currentMazeMapNodeIndex: 0, artifacts: [], artifactsToChoose: [],
    collectedTrialCharacters: [], trialCharactersToChoose: [], mazeTeamIds: s.reino,
    mazeMapNodes: partidas.map(m => ({ mazeNodeType: m.isFinal ? 1 : 0, isComplete: false,
      characters: azar(D.catalogo, 3).map(g => rival(g)) })) } };
}

function cosmeticos() {
  const t = Math.floor(Date.now() / 1000);
  return { portraitsOwned: Object.fromEntries([...Array(600).keys()].map(i => [i, t])), newPortraits: [] };
}

// ---------- API del juego ----------
async function juego(req, env, D, s, n, cuerpo) {
  const url = new URL(req.url), p = url.pathname, q = url.searchParams;
  const ids = q.getAll("ids"), todo = url.search + cuerpo;
  const form = new URLSearchParams(cuerpo);
  const campo = k => q.get(k) ?? form.get(k);
  const chars = personajes(D, s);
  let m;

  if (p.endsWith("/v1/user/team") && q.get("defensive") === "false") s.equipo = ids;
  const ev = (p + todo).match(/\bev(\d+)\b/);
  if (ev && D.eventos[ev[1] - 1]) s.evento = D.eventos[ev[1] - 1];
  if ((m = p.match(/\/v1\/matchmaking\/([0-9a-f-]{36})\/team/))) {
    s.evento = m[1];
    if (ids.length) evento(s, m[1]).equipo = ids;
  }
  if ((m = p.match(/\/v1\/character\/([^/]+)\/skilltree\/buy\/([0-9a-f-]+)/))) {
    const l = s.habilidades[m[1]] || (s.habilidades[m[1]] = []);
    if (!l.includes(m[2])) l.push(m[2]);
  }
  if ((m = p.match(/\/v1\/character\/([^/]+)\/skilltree\/buyAll/))) s.habilidades[m[1]] = D.arbol;
  if ((m = p.match(/\/v1\/user\/avatar\/([^/]+)/))) s.avatar = decodeURIComponent(m[1]);
  if (p.includes("/v1/user/handle")) {
    const h = cuerpo.match(/"handle"\s*:\s*"([^"]+)"/)?.[1] || campo("handle");
    if (h) s.nombre = h.slice(0, 30);
  }

  if (p.includes("/v1/authenticate/")) {
    const moneda = { paid: 0, free: 999999, bonus: 0 };
    return { data: {
      session: { userId: "local" + n, providerUserToken: "token" + n, isGuest: true, isNewUser: false },
      user: { id: "local" + n, publicId: String(665 + n), handle: s.nombre || "Jugador" + n,
        hasFreeHandleChange: false, level: NIVEL, floatLevel: NIVEL, experience: 100000000,
        characterCollectionCapacity: 2000, otherCurrencies: D.recursos,
        skillPoints: D.puntos.map(g => ({ guid: g, amount: 999999 })),
        hardCurrency: moneda, softCurrency: moneda, teamIds: s.equipo, tutorialProgress: 9,
        completedTutorials: 2047, tutorialProgressMap: { FTUE: 9 }, characters: chars,
        avatarId: s.avatar, repCharacterId: s.avatar, battlePassGuid: BATTLE_PASS,
        battlePassPoints: 0, battlePassPremiumActive: true, cosmeticsInstance: cosmeticos() } } };
  }
  if (p.includes("/v1/acts/campaign")) return { data: Object.keys(D.actos) };
  if (p.includes("/v1/events/mazeEvent/")) {
    if (p.includes("/mazeInstance") || p.endsWith("/map")) return laberinto(D, s, n);
    if (p.includes("/team") && ids.length) s.reino = ids;
    return { data: {} };
  }
  if (p.includes("/v1/acts/progress")) {
    if (D.reino.guid && (p + todo).includes(D.reino.guid)) return { data: [D.reino] };
    const actos = structuredClone(D.actos);
    for (const a of Object.values(actos))
      for (const c of a.chapters) for (const x of c.matches) x.isCompleted = s.ganadas.includes(x.guid);
    const pedidos = Object.values(actos).filter(a => (p + todo).includes(a.guid));
    return { data: pedidos.length ? pedidos : Object.values(actos) };
  }
  if (p.includes("/v1/user/collection")) return { data: { characters: chars, specialMoves: moves(D),
    assistMoves: assists(D), nodeModifiers: [], currentTeam: s.equipo, equippedMoves: {},
    syncPvpRecordInstance: {}, eventLockedCharacterIdMap: {} } };
  if (p.endsWith("/v1/fight")) {
    let pedido;
    try { pedido = JSON.parse(cuerpo); } catch { return {}; }
    s.arcade = pedido.type !== "Campaign";
    if (!s.arcade) return peleaHistoria(D, s, pedido);
    s.partida = null;
    return { data: { fights: await peleasPremiadas(D, env, s, n) } };
  }
  if (/\/v1\/fight\/[^/]+\/end/.test(p)) {
    const gano = (p + todo).includes("status=won");
    if (gano && s.partida && !s.ganadas.includes(s.partida)) s.ganadas.push(s.partida);
    if (s.arcade && s.evento) {
      const e = evento(s, s.evento);
      e.racha = gano ? e.racha + 1 : 0;
      if (gano) e.puntos += 500 * e.racha;
      s.arcade = false;
    }
    return { data: {} };
  }
  if (p.endsWith("/v1/user/equip")) {
    const cid = campo("cId");
    if (cid) {
      const lista = [...q, ...form].filter(([k]) => k === "mIds" || k === "mIds[]").map(x => x[1]);
      s.equipados[cid] = { m: lista.join(",").match(/m\d+/g) || [], a: campo("aId") || "" };
    }
    return {};
  }
  if ((m = p.match(/\/v1\/(assistMove|move)\/[^/]+\/evolve/)))
    return { data: { newLevel: m[1] === "move" ? 14 : 19, moveStatInstances: [] } };
  if (/\/v1\/events\/[A-Z]{2}$/.test(p)) return listaEventos(D, s);
  if (req.method === "GET" && p.endsWith("/v1/battlePass")) {
    const t = Date.now();
    return { data: { battlePassGuid: BATTLE_PASS, battlePassPoints: 0, isPremiumActive: true,
      isPremiumPlusActive: false, pointsWereAutoClaimed: false, claimedFreeRewards: [],
      claimedPremiumRewards: [], dailyChallenges: [], weeklyChallenges: [], monthlyChallenges: [],
      dailyExpirationDate: t + DIA, weeklyExpirationDate: t + 7 * DIA, monthlyExpirationDate: t + 30 * DIA } };
  }
  if (p.includes("/v1/directPurchase")) {
    const t = Date.now() + DIA;
    return { data: { refreshTimestamp: t, CocRefreshTime: t, tabsToShow: [{ mappingName: "general" }],
      offers: [], refreshCost: { type: "SoftCurrency", amounts: [50] } } };
  }
  if (p.includes("/v1/ads/info")) return { data: Object.fromEntries(["CabinetRefresh", "teamEnergyRefill",
    "1hrXpBoost", "PrizeFightStreak", "PrizeFightRefresh", "ViewingParlor"]
    .map(t => [t, { watchCount: 0, cycleWatchCount: 0, adsAvailableAt: 0 }])) };
  if (p.includes("/v1/user/cosmetics")) return { data: cosmeticos() };
  if (p.includes("global_settings")) return { data: {} };
  return {};
}

const SUBIR = `<!doctype html><meta name="viewport" content="width=device-width">
<h3>Subir datos.json</h3><form method="post" enctype="multipart/form-data">
<p><input type="password" name="admin" placeholder="Clave ADMIN"></p>
<p><input type="file" name="archivo" accept=".json"></p><button>Subir</button></form>`;
const html = h => new Response(h, { headers: { "content-type": "text/html; charset=utf-8" } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ip = req.headers.get("CF-Connecting-IP");
    if (url.pathname === "/cuenta")
      return req.method === "POST" ? cuenta(req, env, ip) : html(PAGINA);
    if (url.pathname === "/datos") {
      if (req.method !== "POST") return html(SUBIR);
      const f = await req.formData();
      if (!env.ADMIN || f.get("admin") !== env.ADMIN) return texto("Clave incorrecta", 403);
      const t = await f.get("archivo").text();
      JSON.parse(t);
      await env.DB.prepare("INSERT OR REPLACE INTO datos (id, json) VALUES (1, ?)").bind(t).run();
      cache = null;
      return texto("Datos guardados");
    }
    const u = await env.DB.prepare("SELECT n, estado FROM usuarios WHERE ip = ?").bind(ip).first();
    if (!u) return texto("Primero entra en /cuenta", 403);
    const D = await datos(env);
    if (!D) return texto("Falta subir datos.json en /datos", 503);
    const s = nuevoEstado(JSON.parse(u.estado || "{}"));
    const antes = JSON.stringify(s);
    const respuesta = await juego(req, env, D, s, u.n, (await req.text()).slice(0, 100000));
    if (JSON.stringify(s) !== antes)
      await env.DB.prepare("UPDATE usuarios SET estado = ? WHERE n = ?").bind(JSON.stringify(s), u.n).run();
    const r = Response.json(respuesta);
    if (url.pathname.includes("/v1/authenticate/")) r.headers.set("Set-Cookie", `session=local${u.n}; Path=/`);
    return r;
  },
};
