// Whose request is this? The limits on AI use and password guesses count per
// address, so the address must come from something a visitor cannot make up.
//
// On Render every request passes through Cloudflare, which writes the visitor's
// address in cf-connecting-ip and refuses requests that arrive with their own.
// The start of x-forwarded-for can be faked, so it is never used. Its last
// entry is written by the nearest proxy, so that is the fallback.
// Anywhere else, headers are ignored and only the connection itself counts.
const onRender = () => !!process.env.RENDER;

function find(req) {
  const h = req.headers;
  if (onRender() && h['cf-connecting-ip']) return ['cloudflare', h['cf-connecting-ip']];
  if (onRender() && h['x-forwarded-for']) return ['last proxy', String(h['x-forwarded-for']).split(',').at(-1)];
  return ['connection', req.socket.remoteAddress];
}

// One home or phone usually holds a whole block of IPv6 addresses and can hop
// between them, so all addresses in a block count as one visitor.
function block(address) {
  const a = String(address || 'unknown')
    .trim()
    .toLowerCase()
    .slice(0, 64);
  if (!a.includes(':') || a.startsWith('::ffff:')) return a.replace('::ffff:', '');
  const [left, right = ''] = a.split('::'),
    l = left.split(':').filter(Boolean),
    r = right.split(':').filter(Boolean);
  const all = a.includes('::') ? [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r] : l;
  return all
    .slice(0, 4)
    .map(x => x.replace(/^0+(?=.)/, ''))
    .join(':');
}

export const addressOf = req => block(find(req)[1]);
// Which of the three was used, shown by /api/health. Never the address itself.
addressOf.source = req => `counted by ${find(req)[0]}`;
