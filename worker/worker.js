// MAG Aktar bulut yedek Worker'ı (Cloudflare Workers + R2, ücretsiz katman)
// Uç noktalar: /usage /ls /up/:fid/:idx /dl/:fid/:idx /f/:fid (DELETE) /turn
// Cron: süresi dolan dosyaları siler, kota %90'ı geçerse en eskileri siler.

const GB = 1024 ** 3, MB = 1024 ** 2;
const CAP_BYTES = 8 * GB;        // R2 ücretsiz 10 GB; 2 GB pay bırakıyoruz
const MAX_FILE = 256 * MB;       // tek dosya üst sınırı (32 x 8 MB)
const MAX_CHUNK = 10 * MB;
const TTL_DAYS = 3;
const HIGH = 0.9, LOW = 0.7;

const ROOM_RE = /^[A-Za-z0-9_-]{20,64}$/;
const FID_RE = /^[A-Za-z0-9_-]{8,40}$/;

function cors(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || ''),
    'Access-Control-Allow-Methods': 'GET,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'X-Room,X-Total,Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

const json = (obj, status, h) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json', ...h } });

async function scan(env) {
  let cursor, used = 0, files = new Map();
  do {
    const r = await env.BUCKET.list({ cursor, limit: 1000 });
    for (const o of r.objects) {
      used += o.size;
      const [room, fid] = o.key.split('/');
      const k = room + '/' + fid;
      const f = files.get(k) || { room, fid, size: 0, uploaded: 0, keys: [] };
      f.size += o.size;
      f.uploaded = Math.max(f.uploaded, new Date(o.uploaded).getTime());
      f.keys.push(o.key);
      files.set(k, f);
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return { used, files: [...files.values()] };
}

async function cleanup(env) {
  const { used, files } = await scan(env);
  const now = Date.now();
  let cur = used, deleted = 0;
  const kill = async f => { await env.BUCKET.delete(f.keys); cur -= f.size; deleted++; };
  const alive = [];
  for (const f of files) {
    if (now - f.uploaded > TTL_DAYS * 86400000) await kill(f); else alive.push(f);
  }
  if (cur > CAP_BYTES * HIGH) {
    alive.sort((a, b) => a.uploaded - b.uploaded);
    for (const f of alive) {
      if (cur <= CAP_BYTES * LOW) break;
      await kill(f);
    }
  }
  return { deleted, used: cur };
}

export default {
  async fetch(req, env) {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const room = req.headers.get('X-Room') || '';
    if (parts[0] === 'ping') return json({ ok: true }, 200, h);
    if (!ROOM_RE.test(room)) return json({ error: 'oda' }, 401, h);

    try {
      if (parts[0] === 'usage') {
        const { used, files } = await scan(env);
        const mine = files.filter(f => f.room === room);
        return json({ used, cap: CAP_BYTES, maxFile: MAX_FILE, ttlDays: TTL_DAYS, files: files.length, mineFiles: mine.length, mineBytes: mine.reduce((a, f) => a + f.size, 0) }, 200, h);
      }

      if (parts[0] === 'ls') {
        const { files } = await scan(env);
        const mine = files.filter(f => f.room === room).map(f => ({ fid: f.fid, size: f.size, uploaded: f.uploaded }));
        return json({ files: mine }, 200, h);
      }

      if (parts[0] === 'up' && req.method === 'PUT') {
        const fid = parts[1], idx = parseInt(parts[2], 10);
        if (!FID_RE.test(fid) || !(idx >= 0 && idx < 32)) return json({ error: 'parametre' }, 400, h);
        const len = parseInt(req.headers.get('Content-Length') || '0', 10);
        if (len > MAX_CHUNK) return json({ error: 'parça çok büyük' }, 413, h);
        if (idx === 0) {
          const total = parseInt(req.headers.get('X-Total') || '0', 10);
          if (total > MAX_FILE) return json({ error: 'dosya sınırı', maxFile: MAX_FILE }, 413, h);
          const { used } = await scan(env);
          if (used + total > CAP_BYTES) return json({ error: 'kota dolu', used, cap: CAP_BYTES }, 507, h);
        }
        const key = `${room}/${fid}/${String(idx).padStart(3, '0')}`;
        await env.BUCKET.put(key, req.body, { httpMetadata: { contentType: 'application/octet-stream' } });
        return json({ ok: true }, 200, h);
      }

      if (parts[0] === 'dl') {
        const fid = parts[1], idx = parseInt(parts[2], 10);
        if (!FID_RE.test(fid) || !(idx >= 0 && idx < 32)) return json({ error: 'parametre' }, 400, h);
        const obj = await env.BUCKET.get(`${room}/${fid}/${String(idx).padStart(3, '0')}`);
        if (!obj) return json({ error: 'yok' }, 404, h);
        return new Response(obj.body, { headers: { ...h, 'Content-Type': 'application/octet-stream', 'Content-Length': String(obj.size) } });
      }

      if (parts[0] === 'f' && req.method === 'DELETE') {
        const fid = parts[1];
        if (!FID_RE.test(fid)) return json({ error: 'parametre' }, 400, h);
        const l = await env.BUCKET.list({ prefix: `${room}/${fid}/` });
        if (l.objects.length) await env.BUCKET.delete(l.objects.map(o => o.key));
        return json({ ok: true, deleted: l.objects.length }, 200, h);
      }

      if (parts[0] === 'turn') {
        if (!env.TURN_KEY_ID || !env.TURN_API_TOKEN) return json({ iceServers: [] }, 200, h);
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.TURN_API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 })
        });
        if (!r.ok) return json({ iceServers: [] }, 200, h);
        const d = await r.json();
        return json({ iceServers: [d.iceServers] }, 200, h);
      }
      return json({ error: 'bulunamadı' }, 404, h);
    } catch (e) {
      return json({ error: 'sunucu', detail: String(e && e.message || e) }, 500, h);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(cleanup(env));
  }
};
