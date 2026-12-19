import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const sessionId = '2bb5429b-a885-4cfb-93df-93601f088e75';
export const origin = 'https://wlsap.02studio.xyz';
export async function boardFixture(firstMonth = '2027-03') {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const bundle = await build({ entryPoints: [root + '/worker.js'], bundle: true, format: 'esm', write: false });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'board',
          modulesRoot: root,
          modules: [{ type: 'ESModule', path: root + '/worker.js', contents: bundle.outputFiles[0].text }],
          compatibilityDate: '2026-09-01',
          bindings: { FIRST_MONTH: firstMonth },
          kvNamespaces: ['PHOTOS'],
          d1Databases: ['DB'],
          ratelimits: {
            LOGINS: { namespace_id: '41', simple: { limit: 100, period: 60 } },
            WRITES: { namespace_id: '42', simple: { limit: 100, period: 60 } },
            SCHOOL_LOGINS: { namespace_id: '43', simple: { limit: 100, period: 60 } },
          },
          durableObjects: { PS: { className: 'MockSession', scriptName: 'school', useSQLite: true } },
        },
        {
          name: 'school',
          modules: true,
          compatibilityDate: '2026-09-01',
          durableObjects: { PS: { className: 'MockSession', useSQLite: true } },
          script: `export class MockSession {
        constructor(ctx,env) { this.ctx=ctx; this.env=env; }
        async fetch(req) {
          const url=new URL(req.url);
          if (url.pathname==='/logout') return new Response(null,{status:204});
          const path=url.searchParams.get('path');
          if (path==='/public/') return new Response('<input name="serviceTicket" value="fixture">');
          if (path!=='/guardian/home.html') return new Response(null,{status:404});
          const validCookie=this.env.PS.idFromName('${sessionId}').equals(this.ctx.id);
          const form=new URLSearchParams(req.method==='POST' ? await req.text() : '');
          const loggedIn=validCookie || (form.get('pw')==='test-password' && form.get('serviceTicket')==='fixture');
          return new Response(loggedIn ? '<li id="userName" title="private sign-in details">Welcome, <span>Ava 雨 Lin 林</span></li><a id="btnLogout" href="home.html?ac=logoff">Exit</a><a href="attendancedatesall.html?frn=00142&codes=x">0</a>' : '<input name="account">');
        }
      } export default {fetch(){return new Response(null,{status:404})}}`,
        },
      ],
    }),
  );
  try {
    const db = await mf.getD1Database('DB', 'board');
    const directory = new URL('../migrations/', import.meta.url);
    for (const file of (await readdir(directory)).sort()) {
      const migration = await readFile(new URL(file, directory), 'utf8');
      const statements = migration.match(
        /CREATE TRIGGER[\s\S]*?\bEND;|(?:DROP TRIGGER|ALTER TABLE|CREATE (?:TABLE|INDEX))[\s\S]*?;/gi,
      );
      await db.batch(statements.map((s) => db.prepare(s)));
    }
    return {
      mf,
      db,
      async request(path, method = 'GET', data, token, headers = {}) {
        return mf.dispatchFetch('https://apiwlsaplus.02studio.xyz/api/cleanduty' + path, {
          method,
          headers: {
            origin,
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(data ? { 'content-type': 'application/json' } : {}),
            ...headers,
          },
          body: data ? JSON.stringify(data) : undefined,
        });
      },
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
