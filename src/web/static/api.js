// Calls to the console API. POSTs carry the page token; long runs arrive as server-sent events.
const token = document.querySelector('meta[name="myana-token"]')?.content ?? '';
const headers = extra => ({ 'content-type': 'application/json', 'x-myana-token': token, ...extra });

async function json(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

export const get = path => fetch(`/api${path}`, { headers: { accept: 'application/json' } }).then(json);

export const post = (path, body, extra) => fetch(`/api${path}`, {
  method: 'POST',
  headers: headers(extra),
  body: JSON.stringify(body ?? {}),
}).then(json);

export async function stream(path, body, onEvent, extra) {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: headers({ accept: 'text/event-stream', ...extra }),
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok || !res.body) return json(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let cut;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      const data = chunk.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
      if (data) onEvent(JSON.parse(data));
    }
  }
}
