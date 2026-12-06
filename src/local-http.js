import { randomUUID } from 'node:crypto';

export function writeJson(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(value));
}

export function localRequest(req, port) {
  const host = req.headers.host;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export function sameOrigin(req) {
  const { origin, referer, host, 'sec-fetch-site': site } = req.headers;
  if (site && site !== 'same-origin' && site !== 'none') return false;
  if (origin && origin !== `http://${host}`) return false;
  if (referer && !referer.startsWith(`http://${host}/`)) return false;
  return true;
}

export function requestId(req) {
  const id = req.headers['x-macra-command-id'];
  return typeof id === 'string' && /^[a-zA-Z0-9-]{1,60}$/.test(id) ? id : randomUUID();
}

export async function readJson(req) {
  let contents = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    contents += chunk;
    if (Buffer.byteLength(contents) > 16000) throw new Error('Слишком большой запрос');
  }
  const value = JSON.parse(contents);
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Ожидается объект JSON');
  return value;
}

export function log(event, details = {}) {
  console.log(`[MahCaster] ${new Date().toISOString()} ${event} ${JSON.stringify(details)}`);
}
