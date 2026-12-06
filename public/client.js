export const clientBuild = document.querySelector('meta[name="macra-build"]')?.content;

export function subscribe(onSnapshot, onStatus = () => {}) {
  let delay = 250;
  const connect = () => {
    onStatus('connecting');
    const url = new URL('/api/updates', location.href);
    url.protocol = 'ws:';
    const socket = new WebSocket(url);
    socket.onmessage = ({ data }) => {
      const state = JSON.parse(data);
      if (state.buildId !== clientBuild) {
        onStatus('incompatible');
        return;
      }
      delay = 250;
      onStatus('online');
      onSnapshot(state);
    };
    socket.onclose = () => {
      onStatus('offline');
      setTimeout(connect, delay);
      delay = Math.min(5000, delay * 2);
    };
    socket.onerror = () => socket.close();
  };
  connect();
}

export async function postJson(path, payload, onProgress = () => {}, timeout = 12000) {
  const id = crypto.randomUUID();
  onProgress({ id, stage: 'sending' });
  let status;
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MaCRa-Command-Id': id },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout)
    });
    status = response.status;
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${status}`);
    onProgress({ id, stage: 'accepted', status });
    return result;
  } catch (error) {
    onProgress({ id, stage: 'failed', status, message: error.message });
    throw error;
  }
}
