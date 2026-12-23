import http from 'node:http';

const port = Number(process.env.PORT || 8000);
const delayMs = Math.max(0, Number(process.env.MOCK_DELAY_MS || 0));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function itemName(req) {
  const header = req.headers['x-item-name'] || '';
  try { return decodeURIComponent(header); } catch { return header; }
}

function invoiceFor(name) {
  // รูปแบบต้องอยู่ต้นชื่อไฟล์ (มีข้อความต่อท้ายได้) · แบบอื่น = n10000_v700_g10700_m0
  const match = name.match(/^n(\d+)_v(\d+)_g(\d+)_m(\d+)/);
  const [invoice_no, invoice_date, seller, client] = ['MOCK', 'MOCK', 'MOCK', 'MOCK'];
  if (!match) return { invoice_no, invoice_date, seller, client, net: '100.00', vat: '7.00', gross: '107.00' };
  const [, net, vat, gross, missing] = match;
  const fields = [invoice_no, invoice_date, seller, client];
  for (let i = 0; i < Math.min(4, Number(missing)); i++) fields[i] = null;
  return {
    invoice_no: fields[0], invoice_date: fields[1], seller: fields[2], client: fields[3],
    net: (Number(net) / 100).toFixed(2), vat: (Number(vat) / 100).toFixed(2),
    gross: Number(gross) === 0 ? null : (Number(gross) / 100).toFixed(2),
  };
}

function responseContent(item) { return JSON.stringify(invoiceFor(item)); }
function logprobs(content, item) {
  const gross = invoiceFor(item).gross;
  return { content: gross === null ? [] : [{ token: gross, logprob: Math.log(0.9) }] };
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  try { return JSON.parse(body || '{}'); } catch { return {}; }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') return sendJson(res, 200, { status: 'ok' });
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return sendJson(res, 404, { error: 'not found' });
  const body = await readBody(req);
  const item = itemName(req);
  const attempt = Number(req.headers['x-attempt'] || 1);
  if (/poison/i.test(item) || (/fail2/i.test(item) && attempt <= 2)) {
    return sendJson(res, 500, { error: { message: 'mock failure', type: 'server_error' } });
  }
  if (delayMs) await sleep(delayMs);

  const content = responseContent(item);
  const lp = logprobs(content, item);
  const usage = { prompt_tokens: 1, completion_tokens: Math.max(1, content.length), total_tokens: 1 + content.length };
  const id = `chatcmpl-${Date.now()}`;
  const model = body.model || 'invoiceflow';
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const emit = data => res.write(`data: ${JSON.stringify(data)}\n\n`);
    emit({ id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, delta: { role: 'assistant', content }, logprobs: lp, finish_reason: null }] });
    emit({ id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, delta: {}, logprobs: null, finish_reason: 'stop' }], usage });
    res.end('data: [DONE]\n\n');
    return;
  }
  sendJson(res, 200, { id, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, message: { role: 'assistant', content }, logprobs: lp, finish_reason: 'stop' }], usage });
});

server.listen(port, '0.0.0.0');
