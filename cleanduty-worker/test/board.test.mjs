import test from 'node:test';
import assert from 'node:assert/strict';
import { boardFixture, sessionId } from './fixture.mjs';
import { schoolDay } from '../src/worker.js';
import { formatSchoolName, studentIdentity } from '../src/auth.js';

test('formats the bilingual welcome name and preserves names without a complete English equivalent', () => {
  assert.equal(formatSchoolName(' Ava 雨 Lin 林 '), 'Ava Lin');
  assert.equal(formatSchoolName('Élodie&nbsp;O&#39;Neill'), "Élodie O'Neill");
  assert.equal(formatSchoolName('李明'), '李明');
  assert.equal(formatSchoolName('Ava 林'), 'Ava 林');
  assert.equal(formatSchoolName('12345'), null);
  assert.equal(formatSchoolName(''), null);
});

test('school date rolls over at Shanghai midnight and an anonymous home page has no identity', () => {
  assert.equal(schoolDay(Date.parse('2026-11-27T15:59:59Z')), '2026-11-27');
  assert.equal(schoolDay(Date.parse('2026-11-27T16:00:00Z')), '2026-11-28');
  assert.equal(studentIdentity('<input name="account"><a href="attendancedatesall.html?frn=001123">'), null);
});

test('D1, KV and the Worker support the public board and authenticated contributions', async (t) => {
  const { mf, db, request } = await boardFixture();
  t.after(() => mf.dispose());
  const day = schoolDay(),
    path = '/posts/' + day + '/1',
    old = '/posts/2024-01-01/1';
  assert.deepEqual((await (await request('/feed')).json()).posts, []);
  assert.equal((await request(path, 'PUT', {})).status, 401);
  assert.equal((await request('/session', 'POST', {})).status, 401);
  assert.equal(
    (await request('/session', 'POST', {}, null, { cookie: '__Host-wlsaplus_ps=' + crypto.randomUUID() }))
      .status,
    401,
  );
  assert.equal(
    (await request('/session', 'POST', { username: 'student', password: 'incorrect' })).status,
    401,
  );
  const native = await request('/session', 'POST', { username: 'student', password: 'test-password' });
  assert.equal(native.status, 200);
  const auth = await request('/session', 'POST', {}, null, { cookie: '__Host-wlsaplus_ps=' + sessionId });
  assert.equal(auth.status, 200);
  const { token, displayName } = await auth.json();
  const { token: nativeToken, displayName: nativeName } = await native.json();
  assert.equal(displayName, 'Ava Lin');
  assert.equal(nativeName, displayName);
  // A minimal synthetic image container exercises dimensions and metadata removal.
  const source = Buffer.from(
    'ffd8ffe1000645584946ffc0000b080001000101011100ffda0008010100003f0000ffd9',
    'hex',
  );
  const draft = { photo: source.toString('base64'), note: 'Day one', version: 0 };
  assert.equal((await request(path, 'PUT', { ...draft, photo: 'dGVzdA==' }, token)).status, 400);
  const parallel = await Promise.all([
    request(path, 'PUT', draft, token),
    request(path, 'PUT', draft, token),
  ]);
  assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409]);
  const feed = await (await request('/feed', 'GET', null, nativeToken)).json();
  assert.equal(feed.selected, 1);
  assert.equal(feed.posts[0].note, 'Day one');
  const photo = await request('/photos/' + feed.posts[0].photo);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await photo.arrayBuffer()).includes(Buffer.from('EXIF')), false);
  const kv = await mf.getKVNamespace('PHOTOS', 'board');
  await kv.delete(feed.posts[0].photo);
  // A different cache key simulates a fresh edge before KV has propagated.
  const pendingRead = await mf.dispatchFetch(
    'https://other.edge/api/cleanduty/photos/' + feed.posts[0].photo,
  );
  assert.equal(pendingRead.status, 200);
  assert.equal((await request(path, 'PUT', { photo: null, note: 'Edited', version: 1 }, token)).status, 200);
  assert.equal((await request(path, 'PUT', { ...draft, version: 2 }, token)).status, 200);
  assert.equal((await request('/photos/' + feed.posts[0].photo)).status, 404);
  assert.equal((await request('/posts/' + day + '/2', 'PUT', draft, token)).status, 409);
  assert.equal((await request(old, 'PUT', draft, token)).status, 409);
  await db
    .prepare('INSERT INTO posts(day,class,photo,note,version,editor) VALUES(?,?,?,?,?,?)')
    .bind('2024-01-01', 1, 'old-photo', 'archive', 1, 'other')
    .run();
  for (let i = 0; i < 2; i++)
    assert.equal((await (await request(old + '/likes', 'PUT', null, token)).json()).likes, 1);
  assert.equal((await (await request(old + '/likes', 'DELETE', null, token)).json()).likes, 0);
  const reply = { body: 'Clean and tidy', nonce: crypto.randomUUID(), author: 'Client supplied name' };
  for (let i = 0; i < 2; i++)
    assert.equal((await (await request(old + '/comments', 'POST', reply, token)).json()).comments, 1);
  const published = (await (await request(old + '/comments')).json()).items[0];
  assert.equal(published.body, reply.body);
  assert.equal(published.author, displayName);
  await db.prepare('INSERT INTO comments(day,class,actor,nonce,body,created) VALUES(?,?,?,?,?,?)')
    .bind('2024-01-01', 1, 'legacy-actor', crypto.randomUUID(), 'Old comment', 0).run();
  assert.equal((await (await request(old + '/comments')).json()).items[0].author, null);
  assert.equal((await request(old + '/comments', 'POST', reply)).status, 401);
  for (let i = 2; i <= 9; i++) {
    const date = '2024-01-0' + i;
    await db
      .prepare('INSERT INTO posts(day,class,photo,note,version,editor) VALUES(?,?,?,?,?,?)')
      .bind(date, 2, 'archive-' + i, 'note', 1, 'other')
      .run();
  }
  const firstPage = await (await request('/feed')).json();
  const secondPage = await (await request('/feed?before=' + firstPage.next)).json();
  assert.equal(firstPage.posts.length, 8);
  assert.equal(secondPage.posts.length, 2);
  assert.equal(secondPage.next, null);
  assert.equal(
    (await request('/feed', 'GET', null, null, { origin: 'https://unknown.example' })).status,
    403,
  );
  await db.prepare('UPDATE sessions SET expires=0').run();
  assert.equal((await request(path + '/likes', 'PUT', null, token)).status, 401);
});

const jpeg = Buffer.from('ffd8ffc0000b080001000101011100ffda0008010100003f0000ffd9','hex').toString('base64');
const month = schoolDay().slice(0, 7);
const previous = new Date(Date.parse(month + '-01') - 86400000).toISOString().slice(0, 7);

test('the March preview is public and server-side uploads wait for opening day', async t => {
  const first = (Number(month.slice(0, 4)) + 1) + '-03';
  const { mf, request } = await boardFixture(first);
  t.after(() => mf.dispose());
  const { token } = await (await request('/session', 'POST', {}, null, { cookie: '__Host-wlsaplus_ps=' + sessionId })).json();
  const feed = await (await request('/albums')).json();
  assert.equal(feed.firstMonth, first);
  assert.equal(feed.month, first);
  assert.equal(feed.open, false);
  assert.equal((await request('/albums?month=' + month)).status, 400);
  assert.equal((await request('/albums/' + first + '/uploads', 'POST', {photo: jpeg}, token)).status, 409);
  assert.equal((await request('/albums/' + first + '/1', 'PUT', {}, token)).status, 409);
  assert.equal(schoolDay(Date.parse('2027-02-28T16:00:00Z')), '2027-03-01');
});

test('a single monthly gallery publishes atomically, keeps reactions and protects each photo', async t => {
  const { mf, request, db } = await boardFixture(previous);
  t.after(() => mf.dispose());
  const { token } = await (await request('/session', 'POST', {}, null, { cookie: '__Host-wlsaplus_ps=' + sessionId })).json();
  const other = crypto.randomUUID();
  const { digest } = await import('../src/auth.js');
  await db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await digest(other), 'other', Date.now() + 300000).run();
  const path = '/albums/' + month;
  const publish = (photos, version=0, who=token, group=1) => request(path+'/'+group,'PUT',{photos,version},who);
  async function stage(who=token) {
    const res = await request(path+'/uploads','POST',{photo: jpeg},who);
    assert.equal(res.status, 200);
    const {photo} = await res.json();
    return {photo, date: schoolDay(), event: 'Class photo', highlight: 'Together again.'};
  }
  assert.equal((await request(path+'/uploads','POST',{photo:jpeg})).status,401);
  assert.equal((await request(path+'/uploads','POST',{photo:'xyz'},token)).status,400);
  assert.equal((await request(path+'/1','PUT',{})).status,401);
  const one = await stage(), two = await stage(), theirs = await stage(other);
  assert.equal((await request('/photos/'+one.photo)).status,404);
  assert.equal((await publish([])).status,400);
  assert.equal((await publish([one,one])).status,400);
  assert.equal((await publish([{...one,date:'2025-02-29'}])).status,400);
  assert.equal((await publish([{...one,event:' '}])).status,400);
  assert.equal((await publish([{...one,highlight:''}])).status,400);
  assert.equal((await publish([one,theirs])).status,409);
  assert.deepEqual((await (await request('/albums')).json()).posts,[]);
  const photos = [one, two];
  for (let i=0; i<8; i++) photos.push(await stage());
  const concurrent = await Promise.all([publish(photos),publish(photos)]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  const data = await (await request('/albums','GET',null,token)).json();
  assert.equal(data.month,month);
  assert.equal(data.open,true);
  assert.equal(data.selected,1);
  assert.equal(data.posts[0].owned,true);
  assert.deepEqual(data.posts[0].photos,photos);
  assert.equal((await (await request('/albums')).json()).posts[0].owned,false);
  assert.equal((await (await request('/feed')).json()).posts.length,0);
  assert.equal((await request('/photos/'+two.photo)).status,200);
  assert.equal((await publish([theirs],1,other)).status,409);
  assert.equal((await publish([await stage()],0,token,2)).status,409);
  const liked=await (await request(path+'/1/likes','PUT',null,other)).json();
  assert.equal(liked.liked,1);
  assert.deepEqual(liked.photos,photos);
  assert.equal((await request(path+'/1/comments','POST',{body:'Nice!', nonce:crypto.randomUUID()},other)).status,200);
  assert.equal((await publish([two,one],1)).status,200);
  assert.equal((await publish([one],1)).status,409);
  assert.equal((await request('/photos/'+one.photo)).status,200);
  assert.equal((await request('/photos/'+photos[2].photo)).status,404);
  const edited = (await (await request('/albums')).json()).posts[0];
  assert.deepEqual(edited.photos,[two,one]);
  assert.equal(edited.likes,1);
  assert.equal(edited.comments,1);
  assert.equal((await request('/albums/'+previous+'/1','PUT',{version:1,photos},token)).status,409);
  const old = await (await request('/albums?month='+previous)).json();
  assert.equal(old.open,false);
  assert.deepEqual(old.posts,[]);
});
