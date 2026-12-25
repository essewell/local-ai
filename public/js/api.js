// JSON fetch wrapper. Every failure becomes an Error carrying the server's { code, message, detail }.
export class ApiError extends Error {
  constructor({ code, message, detail }) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError({ code: 'APP_DOWN', message: "Can't reach the SpudDeck server. Is it still running? Restart it with npm start." });
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON body handled below */ }
  if (!res.ok || json?.error) {
    const e = json?.error ?? { code: `HTTP_${res.status}`, message: `The server answered ${res.status}.` };
    throw new ApiError(e);
  }
  return json;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
};
