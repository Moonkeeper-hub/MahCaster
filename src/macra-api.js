import {adaptGame, windAt} from './model.js';

const httpMessages = {
  400: 'MaCRa отклонила запрос.',
  401: 'Сессия MaCRa недействительна. Войдите снова.',
  403: 'У аккаунта нет доступа к этим данным MaCRa.',
  404: 'Запрошенные данные MaCRa не найдены.',
  429: 'MaCRa ограничила частоту запросов.',
  500: 'Ошибка на сервере MaCRa.'
};
const apiMessages = {
  bad_credentials: 'Неверный email или пароль.',
  email_not_verified: 'Подтвердите email в MaCRa и войдите снова.',
  game_not_live: 'Партия больше не активна.'
};
const knownCodes = new Set([...Object.keys(apiMessages), 'session_expired', 'login_required', 'event_forbidden', 'event_not_found', 'game_not_found']);
const id = value => Number.isSafeInteger(value) && value > 0;
const person = value => id(value?.id) && typeof value.name === 'string';
const status = value => ['live', 'ended'].includes(value);
const list = (value, check) => Array.isArray(value) && value.every(check);
const four = (value, check) => list(value, check) && value.length === 4;
const gameItem = value => id(value?.id) && status(value.status) && four(value.players, person);
const scoreFields = ['east_score', 'south_score', 'west_score', 'north_score'];
const log = (value, gameId) => value?.id === gameId && four(value.players, person) &&
  (value.round_logs === null || list(value.round_logs, item => id(item?.id) && id(item.round) &&
    id(item.event_sequence) && typeof item.outcome === 'string' && scoreFields.every(field => Number.isFinite(item[field]))));

class ApiError extends Error {
  constructor(category, message, {status = null, code = null, retryAfter = 0, metric = null} = {}) {
    super(message);
    Object.assign(this, {category, status, code, retryAfter, metric});
    this.retryable = ['network', 'timeout'].includes(category) || status === 429 || status >= 500;
  }
}

function parseOrigin(input) {
  let url;
  try { url = new URL(input); } catch { throw new ApiError('url', 'Введите полный адрес сервера MaCRa.'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new ApiError('url', 'Введите адрес MaCRa без пути, параметров и учётных данных. Для удалённого сервера используйте HTTPS.');
  }
  return url.origin;
}

// MaCRa issues exactly one host-only session cookie at /. Its second Set-Cookie
// deletes the legacy Domain cookie and must never overwrite the host-only one.
class SessionCookie {
  #value = null;

  receive(headers, secureOrigin) {
    for (const header of headers.getSetCookie()) {
      const [pair, ...parts] = header.split(';').map(part => part.trim());
      if (!pair.startsWith('token=')) continue;
      const attributes = new Map(parts.map(part => {
        const [name, ...value] = part.split('=');
        return [name.toLowerCase(), value.join('=')];
      }));
      if (attributes.has('domain') || attributes.get('path') !== '/' ||
          (attributes.has('secure') && !secureOrigin)) continue;
      const age = attributes.get('max-age');
      const expires = age === undefined ? Date.parse(attributes.get('expires')) : Date.now() + Number(age) * 1000;
      const value = pair.slice('token='.length);
      this.#value = value && !(expires <= Date.now()) ? {value, expires} : null;
    }
  }

  get header() {
    if (this.#value?.expires <= Date.now()) this.clear();
    return this.#value ? `token=${this.#value.value}` : null;
  }

  clear() { this.#value = null; }
}

function responseError(response, body) {
  const {status} = response;
  let code;
  try { code = JSON.parse(body)?.error; } catch {}
  code = knownCodes.has(code) ? code : null;
  const retry = response.headers.get('retry-after');
  const retryAfter = retry ? Math.max(0, /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) || 0 : 0;
  const message = (code && Object.hasOwn(apiMessages, code) && apiMessages[code]) || httpMessages[status] ||
    (status >= 300 && status < 400 ? 'MaCRa перенаправила запрос. Укажите конечный адрес сервера.' : `MaCRa вернула HTTP ${status}.`);
  return new ApiError(`http_${status}`, message, {status, code, retryAfter});
}

function transportError(error) {
  if (error instanceof ApiError) return error;
  if (['TimeoutError', 'AbortError'].includes(error.name) || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT') {
    return new ApiError('timeout', 'MaCRa не ответила за отведённое время.');
  }
  if (/TLS|SSL|CERT|SELF_SIGNED|VERIFY_LEAF|UNABLE_TO_VERIFY/i.test(error.cause?.code || '')) {
    return new ApiError('tls', 'Не удалось установить защищённое соединение с MaCRa. Проверьте адрес и сертификат.');
  }
  return new ApiError('network', 'Не удалось связаться с MaCRa. Проверьте доступность сервера.');
}

export class MacraApiProvider {
  #cookie = new SessionCookie();
  #lifecycle = new AbortController();

  constructor(input) {
    this.base = parseOrigin(input);
    this.metrics = [];
    this.totalRequests = 0;
    this.totalBytes = 0;
    this.totalErrors = 0;
  }

  cancel() { this.#lifecycle.abort();this.#cookie.clear(); }

  async #request(path, {body, validate = () => true} = {}) {
    const url = new URL(path, this.base);
    const method = body === undefined ? 'GET' : 'POST';
    const headers = {Accept:'application/json'};
    const cookie = this.#cookie.header;
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const metric = {method, url:url.href, path:url.pathname, status:null, contentType:null, bytes:0,
      ms:0, at:Date.now(), failed:false, category:null, message:null, retryAt:null};
    try {
      const response = await fetch(url, {method, headers, body:body === undefined ? undefined : JSON.stringify(body),
        redirect:'manual', signal:AbortSignal.any([this.#lifecycle.signal,AbortSignal.timeout(8000)])});
      metric.status = response.status;
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      metric.contentType = type && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type.slice(0,100) : null;
      if (response.status < 300 || response.status >= 400) this.#cookie.receive(response.headers, url.protocol === 'https:');
      if (response.status === 401) this.#cookie.clear();
      const bytes = await response.arrayBuffer();
      metric.bytes = bytes.byteLength;
      const text = new TextDecoder().decode(bytes);
      if (!response.ok) throw responseError(response, text);
      if (type !== 'application/json' && !type?.endsWith('+json')) {
        throw new ApiError('content_type', 'MaCRa вернула ответ не в формате JSON. Проверьте адрес сервера.');
      }
      let data;
      try { data = JSON.parse(text); } catch { throw new ApiError('json', 'Не удалось разобрать JSON от MaCRa.'); }
      if (!validate(data)) throw new ApiError('schema', 'Структура ответа MaCRa не соответствует API.');
      return data;
    } catch (reason) {
      const error = transportError(reason);
      error.status ??= metric.status;
      error.metric = metric;
      Object.assign(metric, {failed:true, category:error.category, message:error.message});
      this.totalErrors++;
      throw error;
    } finally {
      metric.ms = Date.now() - metric.at;
      this.totalRequests++;
      this.totalBytes += metric.bytes;
      this.metrics = [...this.metrics.filter(item => item.at > Date.now()-60000), metric].slice(-150);
    }
  }

  login(email, password) {
    this.#cookie.clear();
    return this.#request('/auth/login', {body:{email,password}, validate:data => person(data) && !!this.#cookie.header});
  }

  profile(userId) { return this.#request('/api/profile', {validate:data => person(data) && data.id === userId}); }
  event() { return this.#request('/api/event', {validate:data => list(data, person)}); }
  ratings(eventId) { return this.#request(`/api/event/${eventId}/ratings`, {validate:data => Array.isArray(data?.ratings) && Array.isArray(data?.below_minimum)}); }

  async listGames(eventId, statuses = ['live','ended']) {
    const games = [];
    for (const gameStatus of statuses) {
      for (let offset=0;;offset+=50) {
        const result = await this.#request(`/api/event/${eventId}/games?status=${gameStatus}&limit=50&offset=${offset}`, {
          validate:data => typeof data?.has_more === 'boolean' && list(data.games, game => gameItem(game) && game.status === gameStatus) &&
            (!data.has_more || data.games.length === 50)
        });
        games.push(...result.games);
        if (!result.has_more) break;
      }
    }
    return {games, has_more:false};
  }

  async game(gameId, eventId, gameStatus = 'live', {previous} = {}) {
    const path = `/api/event/${eventId}/game/${gameId}`;
    if (gameStatus === 'live') {
      try {
        const view = await this.#request(`${path}/live`, {validate:data => data?.id === gameId && data.status === 'live' &&
          id(data.round?.num) && log(data.log, gameId) && four(data.player_scores, player => person(player) &&
            Number.isFinite(player.score) && typeof player.wind === 'string') &&
          new Set(data.log.players.map(player => player.id)).size === 4 &&
          data.log.players.every(player => data.player_scores.some(score => score.id === player.id))});
        return adaptGame(view);
      } catch (error) {
        if (error.status !== 404 || error.code !== 'game_not_live') throw error;
        const current = await this.#request(`${path}/status`, {validate:data => data?.id === gameId && typeof data.status === 'string'});
        if (current.status !== 'ended') throw error;
      }
    }
    const results = await this.#request(`${path}/result`, {validate:data => data?.id === gameId &&
      four(data.player_results, player => person(player) && Number.isFinite(player.gp))});
    const history = await this.#request(`${path}/logs`, {validate:data => log(data, gameId) &&
      new Set(data.players.map(player => player.id)).size === 4 &&
      data.players.every(player => results.player_results.some(result => result.id === player.id))});
    const last = history.round_logs?.at(-1);
    // Archive logs describe played hands. An observed live hand can already
    // have advanced, including to a new circle before a timed finish.
    const observed = previous?.id===gameId ? previous.round?.num : null;
    const round = Math.max(last?.round??1,observed??1);
    return adaptGame({id:gameId, status:'ended', round:{num:round, kanji:'終'}, log:history,
      player_scores:history.players.map((player, index) => ({...player, wind:windAt(round,index),
        score:last?.[scoreFields[index]] ?? results.player_results.find(result => result.id === player.id).gp}))});
  }

  hud(gameId, eventId) { return this.#request(`/api/event/${eventId}/game/${gameId}/hud`); }
}
