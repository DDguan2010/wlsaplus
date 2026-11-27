import { decodeHTML } from 'entities';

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
export function formatSchoolName(text) {
  const name = decodeHTML(text).normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!name || name.length > 160 || !/\p{L}/u.test(name)) return null;
  // WLSA interleaves English and Chinese given/family names in the welcome banner.
  const parts = name.split(' ');
  const english = parts.filter(part => !/^\p{Script=Han}+$/u.test(part));
  if (english.length !== parts.length && english.length >= 2 &&
      english.every(part => /^[\p{Script=Latin}\p{M}'’.\-]+$/u.test(part))) return english.join(' ');
  return name;
}
async function readProfile(response) {
  const html = await response.text();
  const identity = studentIdentity(html);
  if (!identity) return null;
  let name = '';
  // The surrounding li contains a greeting and its title contains private sign-in details.
  // Only the visible name span belongs in a public comment.
  await new HTMLRewriter().on('#userName > span', {
    text(chunk) { name += chunk.text; },
  }).transform(new Response(html)).arrayBuffer();
  return { identity, displayName: formatSchoolName(name) };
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
  return readProfile(await proxy(stub, '/guardian/home.html', form.toString()));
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
  let profile;
  if (native) {
    try {
      profile = await nativeIdentity(stub, input.username, input.password);
    } finally {
      await stub.fetch('https://session.internal/logout', { method: 'POST' });
    }
  } else {
    profile = await readProfile(await proxy(stub, '/guardian/home.html'));
  }
  if (!profile) throw new ApiError(401, 'Sign in to PowerSchool.');
  // The DO namespace derives an opaque, stable account key. Never publish a school identifier.
  const actor = env.PS.idFromName('clean-duty/student/' + profile.identity).toString();
  const token = crypto.randomUUID();
  const expires = Date.now() + 30 * 60 * 1000;
  const key = await digest(token);
  const writes = [env.DB.prepare('INSERT INTO sessions(token,actor,expires) VALUES(?,?,?)').bind(key, actor, expires)];
  if (profile.displayName) writes.push(env.DB.prepare('INSERT INTO session_names(token,display_name) VALUES(?,?)').bind(key, profile.displayName));
  await env.DB.batch(writes);
  return { token, expires, displayName: profile.displayName };
}
export async function getSession(req, db) {
  const auth = req.headers.get('authorization');
  if (!auth) return null;
  const token = auth.match(/^Bearer (.+)$/)?.[1];
  if (!uuid.test(token || '')) throw new ApiError(401, 'Sign in to PowerSchool.');
  const row = await db
    .prepare('SELECT s.actor,n.display_name AS displayName FROM sessions s LEFT JOIN session_names n USING(token) WHERE s.token=? AND s.expires>?')
    .bind(await digest(token), Date.now())
    .first();
  if (!row) throw new ApiError(401, 'Sign in to PowerSchool.');
  return row;
}
