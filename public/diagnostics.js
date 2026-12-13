import {clientBuild, postJson, subscribe} from './client.js';

const output = document.querySelector('#report');
const report = { clientBuild, userAgent: navigator.userAgent, url: location.origin + location.pathname, events: 0 };
const render = () => {
  output.textContent = JSON.stringify({ ...report, readyState: document.readyState }, null, 2);
};
addEventListener('error', event => { report.lastError = event.message; render(); });
addEventListener('unhandledrejection', event => { report.lastError = String(event.reason); render(); });

async function get() {
  try {
    const response = await fetch('/api/diagnostics', { signal: AbortSignal.timeout(5000) });
    report.get = response.status;
    report.server = await response.json();
  } catch (error) { report.get = error.message; }
  render();
}

document.querySelector('#get').onclick = get;
document.querySelector('#post').onclick = async () => {
  try {
    await postJson('/api/diagnostics', {}, progress => { report.post = progress; render(); });
  } catch {}
};
document.querySelector('#sse').onclick = () => {
  report.sse = 'connecting';
  render();
  const button = document.querySelector('#sse');
  button.disabled = true;
  const stream = new EventSource('/api/events');
  const finish = result => {
    clearTimeout(timeout);
    stream.close();
    report.sse = result;
    button.disabled = false;
    render();
  };
  const timeout = setTimeout(() => finish('timeout'), 5000);
  stream.onmessage = event => finish(`snapshot, revision ${event.lastEventId}`);
  stream.onerror = () => finish('error');
};

const png = new Image();
png.src = '/assets/winds/east.png';
png.decode().then(() => { report.png = `${png.naturalWidth}×${png.naturalHeight}`; },
  error => { report.png = error.message; }).finally(render);
subscribe(state => {
  report.events++;
  report.stateRevision = state.stateRevision;
  report.providerApi = state.diagnostics;
  render();
}, status => { report.webSocket = status; render(); });
get();
