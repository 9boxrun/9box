// Storage for sign-in nonces, sessions, credit balances, deposits, Loop agents and duels.
// Production: Neon Postgres (DATABASE_URL from the Vercel Marketplace integration).
// Tests and local dev: an in-memory stand-in, only when NINEBOX_MEMORY_DB=1.
// Balances are integer micro-USD, keyed by wallet address or by "agent:<id>" for an agent's fee credits.
// Session tokens are stored only as SHA-256 hashes. Chats are never stored.
import { createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";

let backend;

export function store() {
  if (backend) return backend;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) backend = postgres(url);
  else if (process.env.NINEBOX_MEMORY_DB === "1") backend = memory();
  else return null;
  return backend;
}

// Test hook: forget the current backend.
export function resetStore() {
  backend = undefined;
}

const low = (a) => String(a).toLowerCase();

const AGENT_COLUMNS = {
  status: "status",
  launchId: "launch_id",
  logo: "logo",
  token: "token",
  poolId: "pool_id",
  hook: "hook",
  txHash: "tx_hash",
  block: "block",
  error: "error",
  scannedBlock: "scanned_block",
};

function agentRow(r) {
  return {
    id: r.id,
    owner: r.owner,
    name: r.name,
    symbol: r.symbol,
    instructions: r.instructions,
    status: r.status,
    launchId: r.launch_id,
    logo: r.logo,
    token: r.token,
    poolId: r.pool_id,
    hook: r.hook,
    txHash: r.tx_hash,
    block: r.block == null ? null : Number(r.block),
    error: r.error,
    scannedBlock: r.scanned_block == null ? null : Number(r.scanned_block),
    earnedWei: String(r.earned ?? r.earned_wei ?? "0"),
    balance: Number(r.balance || 0),
    createdAt: new Date(r.created_at).getTime(),
  };
}
const duelRow = (r) => ({ id: r.id, vs: r.vs, at: Number(r.at), block: Number(r.block), a: r.a, b: r.b, final: r.final });
const hashToken = (t) => createHash("sha256").update(t).digest("hex");

function postgres(url) {
  const sql = neon(url);
  // Tests use their own tables so they never touch real data.
  const prefix = process.env.NINEBOX_TABLE_PREFIX || "nb_";
  if (!/^[a-z_]+$/.test(prefix)) throw new Error("bad table prefix");
  const t = {
    nonces: `${prefix}nonces`,
    sessions: `${prefix}sessions`,
    balances: `${prefix}balances`,
    deposits: `${prefix}deposits`,
    agents: `${prefix}agents`,
    fees: `${prefix}agent_fees`,
    usage: `${prefix}usage`,
    logos: `${prefix}logos`,
    free: `${prefix}free`,
    duels: `${prefix}duels`,
    kept: `${prefix}kept`,
  };

  let ready;
  const schema = () =>
    sql.transaction([
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.nonces} (nonce text PRIMARY KEY, expires timestamptz NOT NULL)`),
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.sessions} (token_hash text PRIMARY KEY, address text NOT NULL, expires timestamptz NOT NULL)`),
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.balances} (address text PRIMARY KEY, micro bigint NOT NULL DEFAULT 0)`),
      sql.query(
        `CREATE TABLE IF NOT EXISTS ${t.deposits} (hash text PRIMARY KEY, address text NOT NULL, wei numeric NOT NULL,
         eth_usd double precision NOT NULL, credit bigint NOT NULL, block bigint NOT NULL, at timestamptz NOT NULL DEFAULT now())`,
      ),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.deposits}_by_address ON ${t.deposits} (address, at DESC)`),
      sql.query(
        `CREATE TABLE IF NOT EXISTS ${t.agents} (id text PRIMARY KEY, owner text NOT NULL, name text NOT NULL, symbol text NOT NULL,
         instructions text NOT NULL, status text NOT NULL, launch_id text, logo text, token text, pool_id text, hook text, tx_hash text,
         block bigint, error text, polled_at timestamptz, scanned_block bigint, synced_at timestamptz,
         earned_wei numeric NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now())`,
      ),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.agents}_by_owner ON ${t.agents} (owner, created_at DESC)`),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.agents}_by_status ON ${t.agents} (status, created_at DESC)`),
      sql.query(
        `CREATE TABLE IF NOT EXISTS ${t.fees} (id text PRIMARY KEY, agent_id text NOT NULL, wei numeric NOT NULL,
         eth_usd double precision NOT NULL, credit bigint NOT NULL, block bigint NOT NULL, at timestamptz NOT NULL DEFAULT now())`,
      ),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.fees}_by_agent ON ${t.fees} (agent_id, block DESC)`),
      sql.query(
        `CREATE TABLE IF NOT EXISTS ${t.usage} (day date NOT NULL, payer text NOT NULL, agent_id text NOT NULL DEFAULT '',
         replies integer NOT NULL, micro bigint NOT NULL, PRIMARY KEY (day, payer, agent_id))`,
      ),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.usage}_by_agent ON ${t.usage} (agent_id, day DESC)`),
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.free} (key text PRIMARY KEY, used integer NOT NULL)`),
      sql.query(
        `CREATE TABLE IF NOT EXISTS ${t.duels} (id text PRIMARY KEY, vs text, at bigint NOT NULL, block bigint NOT NULL,
         a jsonb NOT NULL, b jsonb NOT NULL, final jsonb)`,
      ),
      sql.query(`CREATE INDEX IF NOT EXISTS ${t.duels}_by_time ON ${t.duels} (at DESC)`),
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.kept} (key text PRIMARY KEY, value jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now())`),
      sql.query(`CREATE TABLE IF NOT EXISTS ${t.logos} (address text PRIMARY KEY, webp text NOT NULL, at timestamptz NOT NULL DEFAULT now())`),
    ]);
  const q = async (text, params) => {
    ready ??= schema().catch(async (e) => {
      // Two cold starts creating the tables at once: the loser retries and finds them.
      if (e?.code === "23505" || e?.code === "42P07") return schema();
      ready = undefined;
      throw e;
    });
    await ready;
    return sql.query(text, params);
  };

  const agentSelect = `SELECT a.*, a.earned_wei::text AS earned, COALESCE(b.micro, 0) AS balance
    FROM ${t.agents} a LEFT JOIN ${t.balances} b ON b.address = 'agent:' || a.id`;

  return {
    kind: "postgres",
    async putNonce(nonce, ttl) {
      await q(`DELETE FROM ${t.nonces} WHERE expires < now()`);
      await q(`INSERT INTO ${t.nonces} (nonce, expires) VALUES ($1, now() + make_interval(secs => $2))`, [nonce, ttl]);
    },
    async takeNonce(nonce) {
      const rows = await q(`DELETE FROM ${t.nonces} WHERE nonce = $1 AND expires > now() RETURNING nonce`, [nonce]);
      return rows.length === 1;
    },
    async putSession(token, address, ttl) {
      await q(`DELETE FROM ${t.sessions} WHERE expires < now()`);
      await q(`INSERT INTO ${t.sessions} (token_hash, address, expires) VALUES ($1, $2, now() + make_interval(secs => $3))`, [
        hashToken(token),
        address,
        ttl,
      ]);
    },
    async sessionAddress(token) {
      const rows = await q(`SELECT address FROM ${t.sessions} WHERE token_hash = $1 AND expires > now()`, [hashToken(token)]);
      return rows[0]?.address ?? null;
    },
    async dropSession(token) {
      await q(`DELETE FROM ${t.sessions} WHERE token_hash = $1`, [hashToken(token)]);
    },
    async balance(address) {
      const rows = await q(`SELECT micro FROM ${t.balances} WHERE address = $1`, [low(address)]);
      return rows.length ? Number(rows[0].micro) : 0;
    },
    // Takes `micro` only if the balance covers it, in one statement.
    async reserve(address, micro) {
      const rows = await q(`UPDATE ${t.balances} SET micro = micro - $2 WHERE address = $1 AND micro >= $2 RETURNING micro`, [
        low(address),
        micro,
      ]);
      if (rows.length) return { ok: true, balance: Number(rows[0].micro) };
      return { ok: false, balance: await this.balance(address) };
    },
    async adjust(address, delta) {
      const rows = await q(
        `INSERT INTO ${t.balances} (address, micro) VALUES ($1, $2)
         ON CONFLICT (address) DO UPDATE SET micro = ${t.balances}.micro + EXCLUDED.micro RETURNING micro`,
        [low(address), delta],
      );
      return Number(rows[0].micro);
    },
    async depositExists(hash) {
      return (await q(`SELECT 1 FROM ${t.deposits} WHERE hash = $1`, [low(hash)])).length > 0;
    },
    // Records the deposit and adds the credit in one statement; a known hash changes nothing.
    async creditDeposit(d) {
      const rows = await q(
        `WITH ins AS (
           INSERT INTO ${t.deposits} (hash, address, wei, eth_usd, credit, block)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (hash) DO NOTHING RETURNING address, credit)
         INSERT INTO ${t.balances} (address, micro) SELECT address, credit FROM ins
         ON CONFLICT (address) DO UPDATE SET micro = ${t.balances}.micro + EXCLUDED.micro
         RETURNING micro`,
        [low(d.hash), low(d.address), d.wei, d.ethUsd, d.credit, d.block],
      );
      return rows.length ? { ok: true, balance: Number(rows[0].micro) } : { ok: false };
    },
    async deposits(address, limit = 10) {
      const rows = await q(
        `SELECT hash, wei::text AS wei, eth_usd, credit, block, at FROM ${t.deposits} WHERE address = $1 ORDER BY at DESC LIMIT $2`,
        [low(address), limit],
      );
      return rows.map((r) => ({ hash: r.hash, wei: r.wei, ethUsd: Number(r.eth_usd), credit: Number(r.credit), block: Number(r.block), at: new Date(r.at).getTime() }));
    },
    async hasDeposit(address) {
      return (await q(`SELECT 1 FROM ${t.deposits} WHERE address = $1 LIMIT 1`, [low(address)])).length > 0;
    },
    async createAgent(a) {
      await q(`INSERT INTO ${t.agents} (id, owner, name, symbol, instructions, status) VALUES ($1, $2, $3, $4, $5, $6)`, [
        a.id,
        low(a.owner),
        a.name,
        a.symbol,
        a.instructions,
        a.status,
      ]);
    },
    async agent(id) {
      const rows = await q(`${agentSelect} WHERE a.id = $1`, [id]);
      return rows.length ? agentRow(rows[0]) : null;
    },
    // An owner's agents in any state, or everyone's live agents.
    async agents({ owner, limit = 60 } = {}) {
      const rows = owner
        ? await q(`${agentSelect} WHERE a.owner = $1 ORDER BY a.created_at DESC LIMIT $2`, [low(owner), limit])
        : await q(`${agentSelect} WHERE a.status = 'confirmed' ORDER BY a.created_at DESC LIMIT $1`, [limit]);
      return rows.map(agentRow);
    },
    // Launches started in the last day that did not fail.
    async agentsToday(owner) {
      const rows = await q(
        `SELECT count(*)::int AS n FROM ${t.agents} WHERE owner = $1 AND created_at > now() - interval '1 day' AND status NOT IN ('failed', 'expired')`,
        [low(owner)],
      );
      return rows[0].n;
    },
    async updateAgent(id, patch) {
      const sets = [];
      const params = [id];
      for (const [k, v] of Object.entries(patch)) {
        const col = AGENT_COLUMNS[k];
        if (!col) throw new Error(`unknown agent field ${k}`);
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      }
      if (sets.length) await q(`UPDATE ${t.agents} SET ${sets.join(", ")} WHERE id = $1`, params);
    },
    // True for the one caller allowed to poll Pons or scan fees now; everyone else waits `ms`.
    async claimAgentPoll(id, ms) {
      const rows = await q(
        `UPDATE ${t.agents} SET polled_at = now() WHERE id = $1 AND (polled_at IS NULL OR polled_at < now() - make_interval(secs => $2)) RETURNING id`,
        [id, ms / 1000],
      );
      return rows.length === 1;
    },
    async claimAgentSync(id, ms) {
      const rows = await q(
        `UPDATE ${t.agents} SET synced_at = now() WHERE id = $1 AND (synced_at IS NULL OR synced_at < now() - make_interval(secs => $2)) RETURNING id`,
        [id, ms / 1000],
      );
      return rows.length === 1;
    },
    // Records one fee sweep and credits the agent, in one statement; a known sweep changes nothing.
    async creditAgentFee(f) {
      const rows = await q(
        `WITH ins AS (
           INSERT INTO ${t.fees} (id, agent_id, wei, eth_usd, credit, block) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING RETURNING agent_id, wei, credit),
         earned AS (UPDATE ${t.agents} SET earned_wei = ${t.agents}.earned_wei + ins.wei FROM ins WHERE ${t.agents}.id = ins.agent_id RETURNING ${t.agents}.id)
         INSERT INTO ${t.balances} (address, micro) SELECT 'agent:' || agent_id, credit FROM ins
         ON CONFLICT (address) DO UPDATE SET micro = ${t.balances}.micro + EXCLUDED.micro
         RETURNING micro`,
        [f.id, f.agentId, f.wei, f.ethUsd, f.credit, f.block],
      );
      return rows.length ? { ok: true, balance: Number(rows[0].micro) } : { ok: false };
    },
    // An agent's fee credits, newest first. A credit's id is "<transaction>:<log index>".
    async agentFees(id, limit = 30) {
      const rows = await q(`SELECT id, wei::text AS wei, credit, at FROM ${t.fees} WHERE agent_id = $1 ORDER BY block DESC LIMIT $2`, [id, limit]);
      return rows.map((r) => ({ tx: r.id.split(":")[0], wei: r.wei, credit: Number(r.credit), at: new Date(r.at).getTime() }));
    },
    // One reply more for this payer today (UTC). Only counts and cost are kept.
    async addUsage({ key, agent = "", micro }) {
      await q(
        `INSERT INTO ${t.usage} (day, payer, agent_id, replies, micro) VALUES ((now() AT TIME ZONE 'utc')::date, $1, $2, 1, $3)
         ON CONFLICT (day, payer, agent_id) DO UPDATE SET replies = ${t.usage}.replies + 1, micro = ${t.usage}.micro + EXCLUDED.micro`,
        [low(key), agent, micro],
      );
    },
    // Daily totals for a payer, or for everyone's chats with an agent. Days without replies are left out.
    async usage({ key, agent }, days = 14) {
      const [col, v] = agent ? ["agent_id", agent] : ["payer", low(key)];
      const rows = await q(
        `SELECT day::text AS day, sum(replies)::int AS replies, sum(micro)::bigint AS micro FROM ${t.usage}
         WHERE ${col} = $1 AND day > (now() AT TIME ZONE 'utc')::date - $2::int GROUP BY day ORDER BY day`,
        [v, days],
      );
      return rows.map((r) => ({ day: r.day, replies: r.replies, micro: Number(r.micro) }));
    },
    // Counts one more use of `key` (a wallet, or a UTC day for everyone) unless `max` is reached.
    async takeFree(key, max) {
      if (max < 1) return false;
      const rows = await q(
        `INSERT INTO ${t.free} (key, used) VALUES ($1, 1)
         ON CONFLICT (key) DO UPDATE SET used = ${t.free}.used + 1 WHERE ${t.free}.used < $2 RETURNING used`,
        [low(key), max],
      );
      return rows.length === 1;
    },
    async giveFree(key) {
      await q(`UPDATE ${t.free} SET used = used - 1 WHERE key = $1 AND used > 0`, [low(key)]);
    },
    async freeUsed(key) {
      const [r] = await q(`SELECT used FROM ${t.free} WHERE key = $1`, [low(key)]);
      return r ? r.used : 0;
    },
    // Coin logos, as small WebP files, by the address the coin gives for its logo. Kept for 60 days.
    async logo(address) {
      const [r] = await q(`SELECT webp FROM ${t.logos} WHERE address = $1`, [address]);
      return r ? Buffer.from(r.webp, "base64") : null;
    },
    async keepLogo(address, image) {
      await q(`INSERT INTO ${t.logos} (address, webp) VALUES ($1, $2) ON CONFLICT (address) DO NOTHING`, [address, Buffer.from(image).toString("base64")]);
      if (Math.random() < 0.02) await q(`DELETE FROM ${t.logos} WHERE at < now() - interval '60 days'`, []);
    },
    // Duels: the coins and starting prices of both sides, and the closing prices once the 24 hours are over.
    async addDuel(d) {
      const rows = await q(`INSERT INTO ${t.duels} (id, vs, at, block, a, b) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id`, [
        d.id, d.vs, d.at, d.block, JSON.stringify(d.a), JSON.stringify(d.b),
      ]);
      return rows.length === 1;
    },
    async duel(id) {
      const [r] = await q(`SELECT * FROM ${t.duels} WHERE id = $1`, [id]);
      return r ? duelRow(r) : null;
    },
    async duels(limit = 12) {
      return (await q(`SELECT * FROM ${t.duels} ORDER BY at DESC, id LIMIT $1`, [limit])).map(duelRow);
    },
    async closeDuel(id, final) {
      await q(`UPDATE ${t.duels} SET final = $2 WHERE id = $1 AND final IS NULL`, [id, JSON.stringify(final)]);
    },
    // One small value by name, with the time it was kept (Unix seconds).
    async keep(key, value) {
      await q(`INSERT INTO ${t.kept} (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, at = now()`, [key, JSON.stringify(value)]);
    },
    async kept(key) {
      const [r] = await q(`SELECT value, at FROM ${t.kept} WHERE key = $1`, [key]);
      return r ? { value: r.value, at: Math.floor(new Date(r.at).getTime() / 1000) } : null;
    },
    // Tests only: remove this prefix's tables.
    async dropTestTables() {
      if (prefix === "nb_") throw new Error("refusing to drop the real tables");
      await sql.transaction(Object.values(t).map((name) => sql.query(`DROP TABLE IF EXISTS ${name}`)));
    },
  };
}

function memory() {
  const nonces = new Map();
  const sessions = new Map();
  const balances = new Map();
  const deposits = new Map();
  const agents = new Map();
  const fees = new Map();
  const usage = new Map();
  const logos = new Map();
  const free = new Map();
  const duels = new Map();
  const kept = new Map();
  const live = (m, k) => {
    const e = m.get(k);
    if (e && e.expires <= Date.now()) {
      m.delete(k);
      return undefined;
    }
    return e;
  };
  const add = (address, delta) => {
    const v = (balances.get(low(address)) || 0) + delta;
    balances.set(low(address), v);
    return v;
  };
  return {
    kind: "memory",
    async addDuel(d) {
      if (duels.has(d.id)) return false;
      duels.set(d.id, { ...structuredClone(d), final: null });
      return true;
    },
    async duel(id) {
      return duels.has(id) ? duelRow(structuredClone(duels.get(id))) : null;
    },
    async duels(limit = 12) {
      return [...duels.values()].sort((x, y) => y.at - x.at || (x.id < y.id ? -1 : 1)).slice(0, limit).map((d) => duelRow(structuredClone(d)));
    },
    async closeDuel(id, final) {
      const d = duels.get(id);
      if (d && !d.final) d.final = structuredClone(final);
    },
    async keep(key, value) {
      kept.set(key, { value: structuredClone(value), at: Math.floor(Date.now() / 1000) });
    },
    async kept(key) {
      return kept.get(key) || null;
    },
    async takeFree(key, max) {
      const n = free.get(low(key)) || 0;
      if (n >= max) return false;
      free.set(low(key), n + 1);
      return true;
    },
    async giveFree(key) {
      const n = free.get(low(key)) || 0;
      if (n > 0) free.set(low(key), n - 1);
    },
    async freeUsed(key) {
      return free.get(low(key)) || 0;
    },
    async logo(address) {
      return logos.get(address) || null;
    },
    async keepLogo(address, image) {
      logos.set(address, Buffer.from(image));
    },
    async putNonce(nonce, ttl) {
      nonces.set(nonce, { expires: Date.now() + ttl * 1000 });
    },
    async takeNonce(nonce) {
      const ok = !!live(nonces, nonce);
      nonces.delete(nonce);
      return ok;
    },
    async putSession(token, address, ttl) {
      sessions.set(hashToken(token), { address, expires: Date.now() + ttl * 1000 });
    },
    async sessionAddress(token) {
      return live(sessions, hashToken(token))?.address ?? null;
    },
    async dropSession(token) {
      sessions.delete(hashToken(token));
    },
    async balance(address) {
      return balances.get(low(address)) || 0;
    },
    async reserve(address, micro) {
      const b = balances.get(low(address)) || 0;
      if (b < micro) return { ok: false, balance: b };
      return { ok: true, balance: add(address, -micro) };
    },
    async adjust(address, delta) {
      return add(address, delta);
    },
    async depositExists(hash) {
      return deposits.has(low(hash));
    },
    async creditDeposit(d) {
      if (deposits.has(low(d.hash))) return { ok: false };
      deposits.set(low(d.hash), { ...d, hash: low(d.hash), address: low(d.address), at: Date.now() });
      return { ok: true, balance: add(d.address, d.credit) };
    },
    async hasDeposit(address) {
      return [...deposits.values()].some((d) => d.address === low(address));
    },
    async createAgent(a) {
      if (agents.has(a.id)) throw new Error("duplicate agent id");
      agents.set(a.id, {
        id: a.id, owner: low(a.owner), name: a.name, symbol: a.symbol, instructions: a.instructions, status: a.status,
        launch_id: null, logo: null, token: null, pool_id: null, hook: null, tx_hash: null, block: null, error: null,
        polled_at: 0, scanned_block: null, synced_at: 0, earned_wei: 0n, created_at: Date.now(),
      });
    },
    async agent(id) {
      const r = agents.get(id);
      return r ? agentRow({ ...r, earned: r.earned_wei.toString(), balance: balances.get(`agent:${id}`) || 0 }) : null;
    },
    async agents({ owner, limit = 60 } = {}) {
      return [...agents.values()]
        .filter((r) => (owner ? r.owner === low(owner) : r.status === "confirmed"))
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, limit)
        .map((r) => agentRow({ ...r, earned: r.earned_wei.toString(), balance: balances.get(`agent:${r.id}`) || 0 }));
    },
    async agentsToday(owner) {
      const since = Date.now() - 86_400_000;
      return [...agents.values()].filter((r) => r.owner === low(owner) && r.created_at > since && !["failed", "expired"].includes(r.status)).length;
    },
    async updateAgent(id, patch) {
      const r = agents.get(id);
      if (!r) return;
      for (const [k, v] of Object.entries(patch)) {
        const col = AGENT_COLUMNS[k];
        if (!col) throw new Error(`unknown agent field ${k}`);
        r[col] = v;
      }
    },
    async claimAgentPoll(id, ms) {
      const r = agents.get(id);
      if (!r || Date.now() - r.polled_at < ms) return false;
      r.polled_at = Date.now();
      return true;
    },
    async claimAgentSync(id, ms) {
      const r = agents.get(id);
      if (!r || Date.now() - r.synced_at < ms) return false;
      r.synced_at = Date.now();
      return true;
    },
    async creditAgentFee(f) {
      if (fees.has(f.id)) return { ok: false };
      fees.set(f.id, { ...f, at: Date.now() });
      const r = agents.get(f.agentId);
      if (r) r.earned_wei += BigInt(f.wei);
      return { ok: true, balance: add(`agent:${f.agentId}`, f.credit) };
    },
    async agentFees(id, limit = 30) {
      return [...fees.values()]
        .filter((f) => f.agentId === id)
        .sort((a, b) => b.block - a.block)
        .slice(0, limit)
        .map((f) => ({ tx: f.id.split(":")[0], wei: String(f.wei), credit: f.credit, at: f.at }));
    },
    async addUsage({ key, agent = "", micro }) {
      const day = new Date().toISOString().slice(0, 10);
      const k = `${day}|${low(key)}|${agent}`;
      const u = usage.get(k) || { day, payer: low(key), agent, replies: 0, micro: 0 };
      u.replies++;
      u.micro += micro;
      usage.set(k, u);
    },
    async usage({ key, agent }, days = 14) {
      const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      const by = new Map();
      for (const u of usage.values()) {
        if (u.day < since || (agent ? u.agent !== agent : u.payer !== low(key))) continue;
        const d = by.get(u.day) || { day: u.day, replies: 0, micro: 0 };
        d.replies += u.replies;
        d.micro += u.micro;
        by.set(u.day, d);
      }
      return [...by.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
    },
    // Tests only: let the next poll or sync run now.
    async resetAgentClocks(id) {
      const r = agents.get(id);
      if (r) r.polled_at = r.synced_at = 0;
    },
    async deposits(address, limit = 10) {
      return [...deposits.values()]
        .filter((d) => d.address === low(address))
        .sort((a, b) => b.at - a.at)
        .slice(0, limit)
        .map(({ hash, wei, ethUsd, credit, block, at }) => ({ hash, wei, ethUsd, credit, block, at }));
    },
  };
}
