import test from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorized, parseCookies, RateWindow, sessionCookie, tokenMatches } from '../src/server/auth';

function req(headers: Record<string, string> = {}) {
  return { headers, socket: { remoteAddress: '127.0.0.1' } } as never;
}

test('operator token must match exactly', () => {
  assert.equal(tokenMatches('s3cret', 's3cret'), true);
  assert.equal(tokenMatches('s3cret ', 's3cret'), false);
  assert.equal(tokenMatches('S3CRET', 's3cret'), false);
  assert.equal(tokenMatches('', 's3cret'), false);
  assert.equal(tokenMatches(null, 's3cret'), false);
  assert.equal(tokenMatches('anything', ''), false);
});

test('parses cookies without breaking on malformed pairs', () => {
  assert.deepEqual(parseCookies('a=1; ce_operator=k3y; b='), { a: '1', ce_operator: 'k3y', b: '' });
  assert.deepEqual(parseCookies('ce_operator=hello%20world'), { ce_operator: 'hello world' });
  assert.deepEqual(parseCookies('bad%zz=1; ok=2'), { 'bad%zz': '1', ok: '2' });
  assert.deepEqual(parseCookies(undefined), {});
});

test('authorizes the header token, the session cookie, or both', () => {
  assert.equal(isAuthorized(req({ 'x-ce-token': 'k3y' }), 'k3y'), true);
  assert.equal(isAuthorized(req({ cookie: 'theme=dark; ce_operator=k3y' }), 'k3y'), true);
  assert.equal(isAuthorized(req({}), 'k3y'), false);
  assert.equal(isAuthorized(req({ 'x-ce-token': 'wrong' }), 'k3y'), false);
  assert.equal(isAuthorized(req({ cookie: 'ce_operator=wrong' }), 'k3y'), false);
  assert.equal(isAuthorized(req({}), ''), true, 'open when no token is configured');
});

test('session cookie is HttpOnly, strict and HTTPS-aware', () => {
  const plain = sessionCookie(req(), 'k3y');
  assert.match(plain, /ce_operator=k3y/);
  assert.match(plain, /HttpOnly/);
  assert.match(plain, /SameSite=Strict/);
  assert.match(plain, /Path=\//);
  assert.doesNotMatch(plain, /Secure/);
  const tls = sessionCookie(req({ 'x-forwarded-proto': 'https' }), 'k3y');
  assert.match(tls, /Secure/);
});

test('rate window blocks after the limit and recovers after the window', () => {
  const w = new RateWindow(3, 1000);
  assert.equal(w.allow('ip', 0), true);
  assert.equal(w.allow('ip', 10), true);
  assert.equal(w.allow('ip', 20), true);
  assert.equal(w.allow('ip', 30), false);
  assert.equal(w.allow('other', 30), true, 'limits are per client');
  assert.equal(w.allow('ip', 1100), true);
});
