// Runs supabase/functions/handover-consume/index.ts itself in Node (types stripped, a stand-in for the
// Supabase client) and checks: opening the link never consumes it, one of many simultaneous requests
// gets the casualty, a failed read or write never burns the link, and each refusal has its own answer.
// The stand-in applies a conditional update at once, as Postgres does; that Postgres does was checked
// apart, with parallel sessions on a real Postgres 16 (V2.99.124's PR).
// Run: node scripts/test_handover_consume.js   (Node 22.13+, no packages)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes } = require('node:module');

const source = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'handover-consume', 'index.ts'), 'utf8');
const js = stripTypeScriptTypes(source).replace(/^import \{ createClient \}.*$/m, '');
assert(!/^import /m.test(js), 'only the Supabase client is imported');

const secretBytes = crypto.randomBytes(24);
const S = secretBytes.toString('base64url');
const H = crypto.createHash('sha256').update(secretBytes).digest('hex');
const tick = () => new Promise((r) => setTimeout(r, Math.random() * 5));

let db, fail, logs;
function reset(over = {}) {
  fail = null; logs = [];
  db = {
    patient_handover_tokens: [{ id: 't1', patient_id: 'p1', incident_id: 'i1', source_event_id: 'e1', token_hash: H, destination_facility: 'בית חולים בדיקה',
      receiving_unit_transport: null, expires_at: new Date(Date.now() + 600000).toISOString(), consumed_at: null, ...over }],
    patients: [{ id: 'p1', visual_id: 'P-001', current_triage: 'red' }],
    events: [{ id: 'e1', payload_json: { mist_summary: { mechanism: 'נפילה', injuries: 'רגל', signs: 'דופק 90', treatment: 'חסם', injury_time: null, internal_note: 'לא לשליחה' } } }],
  };
}
function createClient() {
  return { from(table) {
    const q = { op: 'select', filters: [] };
    const b = {
      select() { return b; }, update(v) { q.op = 'update'; q.values = v; return b; },
      eq(c, v) { q.filters.push((r) => r[c] === v); return b; }, is(c, v) { q.filters.push((r) => r[c] === v); return b; }, gt(c, v) { q.filters.push((r) => r[c] > v); return b; },
      async maybeSingle() {
        await tick();
        if (fail === `${table}:${q.op}`) return { data: null, error: { code: 'X1', message: `down: ${H}` } };
        const hit = db[table].find((r) => q.filters.every((f) => f(r)));
        if (hit && q.op === 'update') Object.assign(hit, q.values);
        return { data: hit ? { ...hit } : null, error: null };
      },
    };
    return b;
  } };
}
let handler;
new Function('createClient', 'Deno', 'console', js)(createClient, { env: { get: () => 'x' }, serve: (h) => { handler = h; } }, { log: (l) => logs.push(l) });

const URL_ = 'https://x.supabase.co/functions/v1/handover-consume';
const post = async (body) => { const r = await handler(new Request(URL_, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })); return { code: r.status, ...(await r.json()) }; };
const consumed = () => db.patient_handover_tokens[0].consumed_at;

(async () => {
  // Opening (or previewing) the link consumes nothing and goes to the page, the secret after the #.
  reset();
  for (const method of ['GET', 'HEAD']) {
    const r = await handler(new Request(`${URL_}?h=${H}&s=${S}`, { method }));
    const to = new URL(r.headers.get('location'));
    assert.equal(r.status, 303); assert.equal(to.search, ''); assert(to.pathname.endsWith('/handover.html'));
    const p = new URLSearchParams(to.hash.slice(1));
    assert.deepEqual([p.get('h'), p.get('s')], [H, S]);
  }
  assert.equal(consumed(), null);
  const pre = await handler(new Request(URL_, { method: 'OPTIONS' }));
  assert(pre.headers.get('access-control-allow-methods').includes('POST') && pre.headers.get('access-control-allow-headers').includes('content-type'));

  // Twenty taps together, many rounds: exactly one crew gets the casualty.
  for (let round = 0; round < 25; round++) {
    reset();
    const all = await Promise.all(Array.from({ length: 20 }, () => post({ h: H, s: S })));
    const won = all.filter((r) => r.code === 200);
    assert.equal(won.length, 1, `round ${round}: ${won.length} winners`);
    assert(all.filter((r) => r !== won[0]).every((r) => r.code === 410 && r.status === 'already_consumed' && !('mist' in r) && !('visual_id' in r)));
    assert(won[0].visual_id === 'P-001' && won[0].triage === 'red' && won[0].mist.mechanism === 'נפילה' && !('internal_note' in won[0].mist));
  }
  const again = await post({ h: H, s: S });
  assert(again.code === 410 && again.consumed_at === consumed());
  assert(!logs.some((l) => l.includes(S) || l.includes(H) || l.includes('P-001') || l.includes('נפילה')), 'no secret, hash or clinical text in the logs');

  // A failed read or write is an error, and the link still works afterwards.
  for (const f of ['patient_handover_tokens:select', 'patients:select', 'events:select', 'patient_handover_tokens:update']) {
    reset(); fail = f;
    assert.equal((await post({ h: H, s: S })).code, 500, f);
    assert(logs.length && !logs.some((l) => l.includes(H)), 'an error log never quotes the request');
    assert.equal(consumed(), null, f);
    fail = null;
    assert.equal((await post({ h: H, s: S })).code, 200, f);
  }
  reset({ expires_at: new Date(Date.now() - 1000).toISOString() });
  assert.deepEqual(await post({ h: H, s: S }), { code: 410, status: 'expired' });
  reset(); db.patient_handover_tokens = [];
  assert.deepEqual(await post({ h: H, s: S }), { code: 404, status: 'not_found' });
  reset();
  assert.deepEqual(await post({ h: H, s: 'AAAA' }), { code: 403, status: 'invalid' });
  assert.deepEqual(await post({ h: H, s: '%%%' }), { code: 403, status: 'invalid' });
  for (const bad of ['', '[]', 'null', '{"h":1,"s":2}', { h: H }]) assert.equal((await post(bad)).code, 400);
  assert.equal(consumed(), null);
  console.log('handover-consume: one winner per link, opening never consumes, failures never burn it');
})().catch((e) => { console.error(e); process.exit(1); });
