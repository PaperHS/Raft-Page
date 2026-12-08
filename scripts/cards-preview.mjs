// Generates the README screenshots in an isolated Obsidian vault against a local mock Raft server.
// The conversation is fictional; the photo is CC0 (see assets/CREDITS.md). macOS only, like test-obsidian.mjs.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, copyFile, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const out = process.env.OUT;
const photo = await readFile(`${repo}assets/source/lisbon-tram.jpg`);
const NOTE = 'Guides/Lisbon/Weekend plan.md';
const noteText = `# Lisbon weekend plan

## Day 1 — Alfama

- Morning: walk from the Sé to Castelo de São Jorge
- Lunch: to decide

## Day 2 — Belém

- Mosteiro dos Jerónimos, then the riverside walk to the tower

## Open questions

- Best viewpoint for sunset?
`;
const hash = createHash('sha256').update(noteText).digest('hex');

const today = new Date(); today.setHours(9, 0, 0, 0);
const at = minutes => new Date(today.getTime() + minutes * 60_000).toISOString();
const people = {
  maya: { senderId: 'maya', senderType: 'user', senderName: 'Maya', senderAvatarUrl: '/api/avatars/maya.svg' },
  leo: { senderId: 'leo', senderType: 'user', senderName: 'Leo', senderAvatarUrl: '/api/avatars/leo.svg' },
  atlas: { senderId: 'atlas', senderType: 'agent', senderName: 'Atlas', senderAvatarUrl: 'pixel:random:atlas', senderDescription: 'Itinerary research' },
  scribe: { senderId: 'scribe', senderType: 'agent', senderName: 'Scribe', senderAvatarUrl: 'pixel:random:scribe', senderDescription: 'Keeps the guide up to date' },
};
let seq = 0;
const say = (who, minutes, content, extra = {}) => ({ id: `m${++seq}`, seq, channelId: 'lisbon', ...people[who], content, createdAt: at(minutes), ...extra });
const messages = [
  say('maya', 12, 'Back from the Alfama walk. Tram 28 was packed by ten — we should tell people to board at **Martim Moniz** early.',
    { attachments: [{ id: 'tram', filename: 'tram-28.jpg', mimeType: 'image/jpeg' }] }),
  say('leo', 14, 'Agreed. And Miradouro de Santa Luzia was a lot quieter than Senhora do Monte for sunset.'),
  say('atlas', 15, 'Day 1 already starts in Alfama in the morning, so an early tram fits without moving anything else.'),
  say('maya', 17, "Let's make that the plan: board tram 28 at Martim Moniz before 9, and sunset at Santa Luzia. @Scribe"),
];

const ask = (id, minutes, content, metadata) => ({ ...say('atlas', minutes, content), id, actionMetadata: metadata });
const future = new Date(Date.now() + 86400_000).toISOString();
const questionAction = { type: 'question:ask', reason: 'Two things decide the Day 2 plan.', addressee: { kind: 'user', userId: 'maya', handle: 'maya' },
  questions: [
    { id: 'start', kind: 'single', text: 'When should Day 2 start?', description: 'Jerónimos opens at 9:30; queues build after 10.', options: [{ value: 'early', label: 'Before 9:30' }, { value: 'late', label: 'After lunch' }] },
    { id: 'extras', kind: 'multiple', text: 'Add any of these?', required: false, options: [{ value: 'lx', label: 'LX Factory' }, { value: 'maat', label: 'MAAT museum' }] },
    { id: 'notes', kind: 'text', text: 'Anything else for Day 2?', required: false },
  ] };
messages.push(ask('q1', 18, 'Question for @Maya: two things decide the Day 2 plan.', { action: questionAction, state: 'prepared', confirmationVersion: 1, expiresAt: future }));
messages.push(ask('q2', 19, 'Please confirm the tram tip.', { action: { type: 'question:ask', addressee: { kind: 'anyone' }, questions: [{ id: 'ok', kind: 'single', text: 'Add the tram tip to Day 1?', options: [{ value: 'yes', label: 'Go ahead' }] }] }, state: 'prepared', confirmationVersion: 1, expiresAt: future }));
messages.push(ask('q3', 20, 'Question for @Leo: which viewpoint?', { action: { ...questionAction, addressee: { kind: 'user', userId: 'leo', handle: 'leo' } }, state: 'prepared', confirmationVersion: 1, expiresAt: future }));
const executed = [];
const initials = { maya: ['M', '#F6C26B'], leo: ['L', '#8EC5FF'] };
const mock = createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const url = new URL(req.url, 'http://localhost');
  const json = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
  const body = raw && !url.pathname.includes('upload') ? JSON.parse(raw) : {};
  if (url.pathname === '/files/tram.jpg') { res.setHeader('content-type', 'image/jpeg'); return res.end(photo); }
  const avatar = /^\/api\/avatars\/(\w+)\.svg$/.exec(url.pathname);
  if (avatar && initials[avatar[1]]) {
    const [letter, fill] = initials[avatar[1]];
    res.setHeader('content-type', 'image/svg+xml');
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${fill}"/><text x="32" y="43" font-family="Helvetica" font-weight="700" font-size="30" text-anchor="middle" fill="#141111">${letter}</text></svg>`);
  }
  if (url.pathname === '/api/servers') return json([{ id: 'srv', slug: 'lisbon-team', name: 'Lisbon team' }]);
  if (url.pathname === '/api/auth/login') return json({ user: { id: 'maya', name: 'maya', displayName: 'Maya' }, accessToken: 'demo', refreshToken: 'demo' });
  if (url.pathname === '/api/channels') return json([{ id: 'lisbon', name: 'lisbon-guide', joined: true }, { id: 'general', name: 'general', joined: true }]);
  if (url.pathname.endsWith('/members')) return json({
    agents: [{ id: 'scribe', name: 'Scribe', displayName: 'Scribe', avatarUrl: 'pixel:random:scribe', activity: 'online' },
      { id: 'atlas', name: 'Atlas', displayName: 'Atlas', avatarUrl: 'pixel:random:atlas', activity: 'working' }],
    humans: [{ id: 'maya', name: 'maya', displayName: 'Maya', avatarUrl: '/api/avatars/maya.svg' }, { id: 'leo', name: 'leo', displayName: 'Leo', avatarUrl: '/api/avatars/leo.svg' }] });
  if (url.pathname === '/api/attachments/urls') return json({ urls: body.attachmentIds.map(id => ({ id, url: `/files/${id}.jpg` })) });
  if (url.pathname.includes('/threads')) { res.statusCode = 404; return json({ error: 'not found' }); }
  const exec = /^\/api\/actions\/(\w+)\/execute$/.exec(url.pathname);
  if (exec) { if (!body.form || typeof body.form.id !== 'string' || typeof body.form.values !== 'object' || Object.keys(body.form).length !== 2) { res.statusCode = 400; return json({ errorCode: 'INVALID_FORM_SUBMISSION', error: 'form must be { id: string, values: object } with no other keys' }); } executed.push({ id: exec[1], body }); return json({ messageId: exec[1], metadata: { state: 'executed', executedByUserName: 'Maya', executedAt: new Date().toISOString() } }); }
  if (url.pathname.startsWith('/api/messages/channel/')) {
    const channel = decodeURIComponent(url.pathname.split('/').pop());
    const after = Number(url.searchParams.get('after') || 0);
    return json({ messages: channel === 'lisbon' ? messages.filter(m => m.seq > after) : [], threadSummariesByParentMessageId: {}, historyLimited: false });
  }
  // Binding notices and anything else the plugin posts are accepted but not shown.
  if (url.pathname === '/api/v2/messages') return json({ id: `sent-${Date.now()}`, content: body.content, senderName: 'Maya', channelId: body.channelId });
  if (url.pathname === '/api/channels/dm') return json({ id: 'dm-scribe' });
  res.statusCode = 404; json({ error: 'missing route' });
});
await new Promise(resolve => mock.listen(4489, '127.0.0.1', resolve));

const root = '/tmp/raft-page-cards';
await rm(root, { recursive: true, force: true });
const profile = `${root}/profile`, vault = `${root}/vault`;
await mkdir(`${vault}/.obsidian/plugins/raft-page`, { recursive: true });
await mkdir(`${vault}/Guides/Lisbon`, { recursive: true });
await mkdir(profile, { recursive: true });
for (const file of ['main.js', 'manifest.json', 'styles.css']) await copyFile(`${repo}${file}`, `${vault}/.obsidian/plugins/raft-page/${file}`);
const appSupport = `${process.env.HOME}/Library/Application Support/obsidian`;
const asar = (await readdir(appSupport)).filter(name => /^obsidian-[\d.]+\.asar$/.test(name)).sort().pop();
if (asar) await copyFile(`${appSupport}/${asar}`, `${profile}/${asar}`);
await writeFile(`${profile}/obsidian.json`, JSON.stringify({ vaults: { 'ffeeddccbbaa0011': { path: vault, ts: Date.now(), open: true } } }));
await writeFile(`${vault}/.obsidian/community-plugins.json`, JSON.stringify(['raft-page']));
await writeFile(`${vault}/.obsidian/app.json`, JSON.stringify({ showInlineTitle: false, nativeMenus: false }));
await writeFile(`${vault}/${NOTE}`, noteText);
await writeFile(`${vault}/Guides/Lisbon/Food.md`, '# Food\n\n- Pastéis de nata in Belém\n');
await writeFile(`${vault}/Guides/Packing list.md`, '# Packing list\n\n- Comfortable shoes (hills!)\n');

const child = spawn('/Applications/Obsidian.app/Contents/MacOS/Obsidian', [`--user-data-dir=${profile}`, '--remote-debugging-port=9228', '--no-sandbox'],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined }, stdio: 'ignore' });
let app, page;
try {
  for (let i = 0; i < 60 && !app; i++) { try { app = await chromium.connectOverCDP('http://127.0.0.1:9228'); } catch { await new Promise(r => setTimeout(r, 500)); } }
  for (let i = 0; i < 60 && !page; i++) { page = app.contexts().flatMap(c => c.pages()).find(p => p.url().includes('obsidian.md')); if (!page) await new Promise(r => setTimeout(r, 500)); }
  await page.waitForTimeout(6000);
  // A fresh vault starts in restricted mode; turn community plugins on for this throwaway vault.
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const plugins = globalThis.app.plugins;
    if (!plugins.isEnabled?.()) await plugins.setEnable(true);
    if (!plugins.plugins['raft-page']) await plugins.enablePlugin('raft-page');
  });
  await page.waitForTimeout(1500);
  const clean = () => page.evaluate(() => document.querySelectorAll('.notice-container .notice').forEach(n => n.remove()));
  const shoot = async name => { await clean(); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${name}.png` }); console.log('SHOT', name); };
  await page.evaluate(async note => {
    const app = globalThis.app, plugin = app.plugins.plugins['raft-page'];
    await plugin.signOut();
    plugin.settings.apiUrl = 'http://127.0.0.1:4489';
    await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath(note));
    await plugin.openView();
    app.workspace.rightSplit.setSize(470);
  }, NOTE);
  const form = page.locator('.raft-login-form');
  await form.waitFor();
  await form.locator('input[type="url"]').fill('https://api.raft.build');
  await form.locator('input[type="text"]').fill('/lisbon-team');
  await form.locator('input[type="email"]').fill('maya@example.com');
  await form.locator('input[type="password"]').fill('demo');
  await shoot('signin');
  // The screenshot shows the official server; the session itself talks to the local mock.
  await form.locator('input[type="url"]').fill('http://127.0.0.1:4489');
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Back from the Alfama walk', { exact: false }).waitFor();
  await page.locator('.raft-history').evaluate(el => { el.scrollTop = el.scrollHeight; });

  await page.locator('.raft-question-card').first().waitFor({ timeout: 15000 });
  const card = page.locator('.raft-question-card').first();
  await card.scrollIntoViewIfNeeded();
  await shoot('cards-light');
  await card.locator('.raft-question-option').filter({ hasText: 'After lunch' }).click();
  await card.locator('.raft-question-option').filter({ hasText: 'Other…' }).first().click();
  await card.locator('button.mod-cta').click();
  await page.waitForTimeout(300);
  await shoot('cards-errors');
  await card.locator('.raft-question-option').filter({ hasText: 'Before 9:30' }).click();
  await card.locator('.raft-question-option').filter({ hasText: 'MAAT museum' }).click();
  await card.locator('textarea').fill('Lunch near the tower.');
  await shoot('cards-filled');
  await card.locator('button.mod-cta').click();
  await page.locator('.raft-question-card[data-card-state="executed"]').first().waitFor({ timeout: 10000 });
  await shoot('cards-answered');
  console.log('EXECUTED', JSON.stringify(executed));
  await page.evaluate(() => document.body.classList.replace('theme-light', 'theme-dark'));
  await page.locator('.raft-question-card').nth(1).scrollIntoViewIfNeeded();
  await shoot('cards-dark');
  await page.locator('.raft-question-card').nth(1).locator('button.mod-cta').click();
  await page.waitForTimeout(800);
  console.log('EXECUTED2', JSON.stringify(executed));
  await shoot('cards-confirm-done-dark');
} finally {
  await app?.close().catch(() => {});
  child.kill();
  mock.close();
}
