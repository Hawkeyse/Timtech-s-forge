/**
 * First-run setup: creates the admin account (and, with --demo, a small
 * amount of data so the dashboard has something to show).
 *   npm run setup            → admin only
 *   npm run reset            → wipe and recreate
 *   node src/db/seed.js --demo
 */
import fs from 'node:fs';
import config from '../config.js';

const args = new Set(process.argv.slice(2));

if (args.has('--reset')) {
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(config.db.file + suffix, { force: true });
  }
  fs.rmSync(config.runtime.botDir, { recursive: true, force: true });
  console.log('Wiped database and bot workspaces');
}

const { one, run } = await import('./index.js');
const { register } = await import('../services/auth.service.js');
const { settleInvoice } = await import('../services/billing.service.js');
const { id: newId } = await import('../lib/ids.js');

const adminEmail = config.admin.email.trim().toLowerCase();
const existing = one(`SELECT id, email, role FROM users WHERE email = ?`, adminEmail);

if (existing) {
  if (existing.role !== 'admin') run(`UPDATE users SET role = 'admin' WHERE id = ?`, existing.id);
  console.log(`Admin already exists — ${existing.email}`);
} else {
  const { user } = await register({
    name: config.admin.name,
    email: config.admin.email,
    password: config.admin.password,
  });
  run(`UPDATE users SET role = 'admin' WHERE id = ?`, user.id);
  console.log(`Admin created — ${user.email}`);
  if (config.admin.password === 'ChangeMe123!') {
    console.log('WARNING: that is the default password. Set ADMIN_PASSWORD in .env and run `npm run reset`.');
  }
}

if (args.has('--demo')) {
  const email = 'kwame@example.com';
  let demo = one(`SELECT * FROM users WHERE email = ?`, email);

  if (!demo) {
    const { user } = await register({ name: 'Kwame Mensah', email, password: 'Password123!' });
    demo = user;

    // Give them a Basic plan, the way a real payment would.
    const invoiceId = newId('inv');
    run(
      `INSERT INTO invoices (id, user_id, plan_id, cycle, amount, currency, status, provider, created_at)
       VALUES (?,?,'basic','monthly',2500,'GHS','pending','manual',?)`,
      invoiceId, user.id, Date.now(),
    );
    settleInvoice(invoiceId);

    run(
      `INSERT INTO bots (id, user_id, name, icon, platform, stack, repo_url, branch, status, desired_state, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,'stopped','stopped',?,?)`,
      newId('bot'), user.id, 'Community Music Bot', 'bot3', 'discord', 'node',
      'https://github.com/octocat/Hello-World', 'master', Date.now(), Date.now(),
    );

    console.log(`Demo user created — ${email} / Password123!  (Basic plan, 1 bot)`);
  } else {
    console.log(`Demo user already exists — ${email}`);
  }
}

console.log('\nReady. Run `npm start`, then open http://localhost:%s', config.port);
process.exit(0);
