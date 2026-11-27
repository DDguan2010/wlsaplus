const WEB_ORIGIN = 'https://wlsap.02studio.xyz';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function studentIdentity(html) {
  if (!/<a\s[^>]*\bid=["']btnLogout["']/i.test(html) || /<input\s[^>]*name=["']account["']/i.test(html))
    return null;
  return html.match(/href=["'](?:\/guardian\/)?attendancedatesall\.html\?frn=(001\d{1,12})\b/i)?.[1] ?? null;
}
async function proxy(stub, path, body) {
  const url = new URL('https://session.internal/proxy');
  url.searchParams.set('path', path);
  const res = await stub.fetch(
    url,
    body ? { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body } : {},
  );
  if (!res.ok) throw new ApiError(res.status === 429 ? 429 : 502, 'PowerSchool is temporarily unavailable.');
  return res;
}
async function nativeIdentity(stub, username, password) {
  const fields = {};
  const input = new HTMLRewriter().on('input[name]', {
    element(el) {
      fields[el.getAttribute('name')] = el.getAttribute('value') || '';
    },
  });
  await input.transform(await proxy(stub, '/public/')).arrayBuffer();
  const form = new URLSearchParams({
    account: username,
    pw: password,
    dbpw: password,
    translator_username: '',
    translator_password: '',
    translator_ldappassword: '',
    translatorpw: '',
    returnUrl: fields.returnUrl || '',
    serviceName: fields.serviceName || 'PS Parent Portal',
    serviceTicket: fields.serviceTicket || '',
    pcasServerUrl: fields.pcasServerUrl || '/',
    credentialType: fields.credentialType || 'User Id and Password Credential',
    request_locale: fields.request_locale || '',
  });
  return studentIdentity(await (await proxy(stub, '/guardian/home.html', form.toString())).text());
}
export async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function startSession(req, env, input) {
  const native = Object.hasOwn(input, 'password');
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-wlsaplus_ps=([^;]+)/)?.[1];
  if (!native && (req.headers.get('origin') !== WEB_ORIGIN || !uuid.test(cookie || '')))
    throw new ApiError(401, 'Sign in to PowerSchool.');
  if (
    native &&
    (typeof input.username !== 'string' ||
      typeof input.password !== 'string' ||
      !input.username ||
      !input.password ||
      input.username.length > 200 ||
      input.password.length > 512)
  )
    throw new ApiError(400, 'Invalid sign-in request.');
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  if (native && !(await env.SCHOOL_LOGINS.limit({ key: ip })).success)
    throw new ApiError(429, 'Please try again in a minute.');
  if (
    !(
      await env.LOGINS.limit({
        key: native ? 'native:' + (await digest(input.username.trim().toLowerCase())) : 'web:' + cookie,
      })
    ).success
  )
    throw new ApiError(429, 'Please try again in a minute.');
  const id = env.PS.idFromName(native ? crypto.randomUUID() : cookie);
  const stub = env.PS.get(id);
  let identity;
  if (native) {
    try {
      identity = await nativeIdentity(stub, input.username, input.password);
    } finally {
      await stub.fetch('https://session.internal/logout', { method: 'POST' });
    }
  } else {
    identity = studentIdentity(await (await proxy(stub, '/guardian/home.html')).text());
  }
  if (!identity) throw new ApiError(401, 'Sign in to PowerSchool.');
  // The DO namespace derives an opaque, stable account key. Never publish a school identifier.
  const actor = env.PS.idFromName('clean-duty/student/' + identity).toString();
  const token = crypto.randomUUID();
  const expires = Date.now() + 30 * 60 * 1000;
  await env.DB.prepare('INSERT INTO sessions VALUES(?,?,?)')
    .bind(await digest(token), actor, expires)
    .run();
  return { token, expires };
}
export async function getActor(req, db) {
  const auth = req.headers.get('authorization');
  if (!auth) return null;
  const token = auth.match(/^Bearer (.+)$/)?.[1];
  if (!uuid.test(token || '')) throw new ApiError(401, 'Sign in to PowerSchool.');
  const row = await db
    .prepare('SELECT actor FROM sessions WHERE token=? AND expires>?')
    .bind(await digest(token), Date.now())
    .first();
  if (!row) throw new ApiError(401, 'Sign in to PowerSchool.');
  return row.actor;
}
