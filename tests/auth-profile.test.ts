import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../backend/src/app.js';
import { hashPassword, type AccountProfile, type AccountStore, type NewAccount, type ProfilePatch } from '../backend/src/auth/accounts.js';
import { issueAccessToken } from '../backend/src/auth/jwt.js';
import type { AuthenticatedUser } from '../backend/src/auth/types.js';

class MemoryAccounts implements AccountStore {
  rows = new Map<string, AccountProfile & { passwordHash: string }>();
  async create(account: NewAccount) {
    if ([...this.rows.values()].some(row => row.email === account.email)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    const result = { id: String(this.rows.size + 1).padStart(24, '0'), ...account };
    this.rows.set(result.id, result);
    return publicProfile(result);
  }
  async findByEmail(email: string) { const row = [...this.rows.values()].find(item => item.email === email); return row ? { profile: publicProfile(row), passwordHash: row.passwordHash } : null; }
  async findProfile(id: string) { const row = this.rows.get(id); return row ? publicProfile(row) : null; }
  async updateProfile(id: string, patch: ProfilePatch) {
    const row = this.rows.get(id); if (!row) return null;
    Object.assign(row, patch);
    if (patch.deliveryAddress === null) delete row.deliveryAddress;
    if (patch.defaultBudget === null) delete row.defaultBudget;
    return publicProfile(row);
  }
}
function publicProfile(row: AccountProfile & { passwordHash: string }): AccountProfile { const { passwordHash: _secret, ...profile } = row; return structuredClone(profile); }
function user(id: string): AuthenticatedUser { return { id, diet: 'veg', allergens: [], city: 'Bengaluru' }; }
async function withServer<T>(fn: (base: string, accounts: MemoryAccounts) => Promise<T>) {
  const accounts = new MemoryAccounts();
  const app = createApp({ accountStore: accounts, userLookup: async id => user(id) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await fn(base, accounts); } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
const post = (base: string, path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('signup validates input, hashes passwords, issues JWT, and never returns password hash', async () => {
  await withServer(async (base, accounts) => {
    const response = await post(base, '/api/auth/signup', { email: ' POoja@example.com ', password: 'correct horse battery', name: 'Pooja', diet: 'jain', allergens: ['peanut'], city: 'Pune', defaultBudget: 600, deliveryAddress: { line1: '12 Sample Road', city: 'Pune' } });
    assert.equal(response.status, 201);
    const body = await response.json() as { token: string; profile: Record<string, unknown> };
    assert.equal(body.profile.email, 'pooja@example.com');
    assert.equal(body.profile.diet, 'jain');
    assert.equal('passwordHash' in body.profile, false);
    assert.ok(accounts.rows.get(String(body.profile.id))?.passwordHash.startsWith('scrypt$'));
    assert.match(body.token, /^[^.]+.[^.]+.[^.]+$/);
  });
});

test('login verifies credentials and returns a generic error for wrong credentials or unknown email', async () => {
  await withServer(async (base, accounts) => {
    await accounts.create({ email: 'member@example.com', passwordHash: await hashPassword('long-enough-password'), name: 'Member', diet: 'veg', allergens: [], city: 'Delhi' });
    const valid = await post(base, '/api/auth/login', { email: 'MEMBER@example.com', password: 'long-enough-password' });
    assert.equal(valid.status, 200);
    const wrong = await post(base, '/api/auth/login', { email: 'member@example.com', password: 'wrong-password' });
    const unknown = await post(base, '/api/auth/login', { email: 'unknown@example.com', password: 'wrong-password' });
    assert.equal(wrong.status, 401); assert.equal(unknown.status, 401);
    assert.deepEqual(await wrong.json(), await unknown.json());
  });
});

test('signup rejects weak passwords and duplicate email addresses', async () => {
  await withServer(async base => {
    assert.equal((await post(base, '/api/auth/signup', { email: 'a@example.com', password: 'short', name: 'A', city: 'Pune' })).status, 400);
    const input = { email: 'same@example.com', password: 'long-enough-password', name: 'A', city: 'Pune' };
    assert.equal((await post(base, '/api/auth/signup', input)).status, 201);
    assert.equal((await post(base, '/api/auth/signup', input)).status, 409);
  });
});

test('profile read and update require authentication and are scoped to token subject', async () => {
  await withServer(async (base, accounts) => {
    const first = await accounts.create({ email: 'one@example.com', passwordHash: await hashPassword('long-enough-password'), name: 'One', diet: 'veg', allergens: [], city: 'Pune' });
    const second = await accounts.create({ email: 'two@example.com', passwordHash: await hashPassword('long-enough-password'), name: 'Two', diet: 'nonveg', allergens: [], city: 'Mumbai' });
    assert.equal((await fetch(`${base}/api/profile`)).status, 401);
    const headers = (id: string) => ({ authorization: `Bearer ${issueAccessToken(id)}`, 'content-type': 'application/json' });
    const own = await fetch(`${base}/api/profile`, { headers: headers(first.id) });
    assert.equal((await own.json() as { profile: AccountProfile }).profile.email, 'one@example.com');
    const changed = await fetch(`${base}/api/profile`, { method: 'PATCH', headers: headers(first.id), body: JSON.stringify({ diet: 'jain', allergens: ['peanut'], city: 'Bengaluru', defaultBudget: 700, deliveryAddress: { line1: 'Main Road', city: 'Bengaluru' } }) });
    assert.equal(changed.status, 200);
    const profile = (await changed.json() as { profile: AccountProfile }).profile;
    assert.equal(profile.diet, 'jain'); assert.deepEqual(profile.allergens, ['peanut']); assert.equal(profile.defaultBudget, 700);
    const secondProfile = (await (await fetch(`${base}/api/profile`, { headers: headers(second.id) })).json() as { profile: AccountProfile }).profile;
    assert.equal(secondProfile.city, 'Mumbai'); assert.equal(secondProfile.diet, 'nonveg');
  });
});

test('profile patch rejects invalid or empty updates and cannot set another user id', async () => {
  await withServer(async (base, accounts) => {
    const row = await accounts.create({ email: 'one@example.com', passwordHash: await hashPassword('long-enough-password'), name: 'One', diet: 'veg', allergens: [], city: 'Pune' });
    const headers = { authorization: `Bearer ${issueAccessToken(row.id)}`, 'content-type': 'application/json' };
    assert.equal((await fetch(`${base}/api/profile`, { method: 'PATCH', headers, body: JSON.stringify({}) })).status, 400);
    assert.equal((await fetch(`${base}/api/profile`, { method: 'PATCH', headers, body: JSON.stringify({ diet: 'unsafe' }) })).status, 400);
    assert.equal((await fetch(`${base}/api/profile`, { method: 'PATCH', headers, body: JSON.stringify({ id: '2'.repeat(24), city: 'Delhi' }) })).status, 400);
  });
});
