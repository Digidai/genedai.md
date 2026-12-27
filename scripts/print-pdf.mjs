// Prints the page agent-browser has open to a PDF, at the paper size the page's CSS asks for
// (@page size). agent-browser's own `pdf` command always prints US Letter.
// Usage: node scripts/print-pdf.mjs <page-url> <out.pdf> <title> <author>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [url, out, title, author] = process.argv.slice(2);
if (!author) throw new Error('usage: print-pdf.mjs <page-url> <out.pdf> <title> <author>');

// Chrome writes the page title as the PDF's Title, its own user-agent string as Creator, and no Author.
// This appends an incremental update (a new Info dictionary, then a cross-reference section that points
// to it and back to the original one), so the rest of the file stays byte for byte as Chrome printed it.
function withInfo(pdf) {
  const text = pdf.toString('latin1');
  const trailer = text.slice(text.lastIndexOf('trailer'));
  const num = (re) => { const m = trailer.match(re); if (!m) throw new Error(`PDF trailer has no ${re}`); return m[1]; };
  const info = num(/\/Info (\d+) 0 R/), date = text.match(/\/CreationDate \(([^)]*)\)/)?.[1];
  const str = (t) => `<FEFF${Buffer.from(t, 'utf16le').swap16().toString('hex').toUpperCase()}>`;
  const obj = `\n${info} 0 obj\n<</Title ${str(title)} /Author ${str(author)} /Creator (genedai.md)`
    + (date ? ` /CreationDate (${date}) /ModDate (${date})` : '') + '>>\nendobj\n';
  const at = pdf.length + 1, xref = pdf.length + Buffer.byteLength(obj);
  return Buffer.concat([pdf, Buffer.from(obj + `xref\n${info} 1\n${String(at).padStart(10, '0')} 00000 n \n`
    + `trailer\n<</Size ${num(/\/Size (\d+)/)} /Root ${num(/\/Root (\d+ \d+ R)/)} /Info ${info} 0 R /Prev ${num(/startxref\s+(\d+)/)}>>\n`
    + `startxref\n${xref}\n%%EOF\n`)]);
}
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
writeFileSync(out, withInfo(Buffer.from(data, 'base64')));
ws.close();
