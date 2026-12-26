// Prints the page agent-browser has open to a PDF, at the paper size the page's CSS asks for
// (@page size). agent-browser's own `pdf` command always prints US Letter.
// Usage: node scripts/print-pdf.mjs <page-url> <out.pdf>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [url, out] = process.argv.slice(2);
const ws = new WebSocket(execFileSync('agent-browser', ['get', 'cdp-url'], { encoding: 'utf8' }).trim());
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('cannot reach agent-browser over CDP')); });

let id = 0;
const waiting = new Map();
ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  const p = waiting.get(msg.id);
  if (!p) return;
  waiting.delete(msg.id);
  msg.error ? p.fail(new Error(msg.error.message)) : p.ok(msg.result);
};
const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
  waiting.set(++id, { ok, fail });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

const { targetInfos } = await send('Target.getTargets');
const page = targetInfos.find((t) => t.type === 'page' && t.url === url);
if (!page) throw new Error(`agent-browser has no page open at ${url}`);
const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
const { data } = await send('Page.printToPDF', { preferCSSPageSize: true }, sessionId);
writeFileSync(out, Buffer.from(data, 'base64'));
ws.close();
