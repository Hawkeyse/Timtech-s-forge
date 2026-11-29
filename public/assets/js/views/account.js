import { api, session, el, toast, dateOf, cedis } from '../api.js';
import { icon } from '../icons.js';
import { USER_AVATARS, avatarPicker } from '../avatars.js';
import realtime from '../realtime.js';
import { sectionHead, tile } from './components.js';

export default async function accountView(ctx) {
  const { user, account } = await api.get('/auth/me');
  const personalMode = Boolean(ctx.store.site?.privateMode);

  /* ── profile ── */

  const nameInput = el('input.input', { value: user.name, maxlength: '80' });
  const phoneInput = el('input.input', { value: user.phone || '', placeholder: '024 000 0000', type: 'tel' });

  const avatar = avatarPicker({
    options: USER_AVATARS,
    value: user.avatar,
    line: true,
  });

  const saveProfile = async () => {
    try {
      const result = await api.patch('/auth/me', {
        name: nameInput.value.trim(),
        phone: personalMode ? undefined : phoneInput.value.trim() || null,
        avatar: avatar.value(),
      });
      session.save({ user: result.user });
      await ctx.refreshMe();
      toast('Profile saved', 'ok', { icon: 'check' });
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  /* ── password ── */

  const currentInput = el('input.input', { type: 'password', autocomplete: 'current-password' });
  const newInput = el('input.input', { type: 'password', autocomplete: 'new-password' });
  const confirmInput = el('input.input', { type: 'password', autocomplete: 'new-password' });

  const savePassword = async () => {
    if (newInput.value.length < 8) return toast('Use at least 8 characters.', 'error');
    if (newInput.value !== confirmInput.value) return toast('The two new passwords do not match.', 'error');
    try {
      await api.post('/auth/password', { currentPassword: currentInput.value, newPassword: newInput.value });
      [currentInput, newInput, confirmInput].forEach((i) => { i.value = ''; });
      toast('Password changed', 'ok', { icon: 'key' });
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return el('div.stack', {},
    sectionHead('Account', user.email),

    el('div.tiles', {},
      tile('Member since', dateOf(user.created_at), '', 'clock'),
      tile('Bots', `${account.bots}`, personalMode ? 'personal bots' : account.unpaid ? `${account.unpaid} without a plan` : 'all on a plan', 'bot'),
      personalMode
        ? tile('Billing', 'Off', 'private instance', 'lock')
        : tile('Monthly spend', cedis(account.monthlySpend), `${account.paid} active plan${account.paid === 1 ? '' : 's'}`, 'card'),
      tile('Connection', realtime.online ? 'Live' : 'Offline', 'realtime log stream', realtime.online ? 'wifi' : 'ban'),
    ),

    el('div', { style: { display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))' } },
      el('div.card', {},
        el('h3.card-title', { style: { marginBottom: '15px' } }, icon('user', { size: 16 }), 'Profile'),
        el('div.stack', {},
          el('div.field', {}, el('span.label', {}, 'Name'), nameInput),
          el('div.field', {},
            el('span.label', {}, 'Email'),
            el('input.input', { value: user.email, disabled: true }),
            el('span.hint', {}, 'Contact support if you need to change this.'),
          ),
          !personalMode && el('div.field', {}, el('span.label', {}, 'Phone'), phoneInput,
            el('span.hint', {}, 'Only used for payment receipts and support.')),
          el('div.field', {}, el('span.label', {}, 'Avatar'), avatar.node),
          el('button.btn.btn-primary', { onclick: saveProfile, style: { justifySelf: 'start' } },
            icon('save', { size: 15 }), 'Save profile'),
        ),
      ),

      el('div.card', {},
        el('h3.card-title', { style: { marginBottom: '15px' } }, icon('key', { size: 16 }), 'Password'),
        el('div.stack', {},
          el('div.field', {}, el('span.label', {}, 'Current password'), currentInput),
          el('div.field', {}, el('span.label', {}, 'New password'), newInput,
            el('span.hint', {}, 'At least 8 characters.')),
          el('div.field', {}, el('span.label', {}, 'Confirm new password'), confirmInput),
          el('button.btn.btn-primary', { onclick: savePassword, style: { justifySelf: 'start' } },
            icon('key', { size: 15 }), 'Change password'),
        ),
      ),
    ),

    !personalMode && el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '9px' } }, icon('headset', { size: 16 }), 'Need a hand?'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'Stuck on a deploy, a payment, or a bot that will not behave? Reach out — we answer in plain language.'),
      el('div.row.wrap-row', {},
        ctx.store.site
          ? el('a.btn.btn-ghost', {
              href: `https://wa.me/${String(ctx.store.site.support.whatsapp).replace(/[^\d]/g, '')}`,
              target: '_blank', rel: 'noopener',
            }, icon('whatsapp', { size: 15 }), 'WhatsApp support')
          : null,
        ctx.store.site
          ? el('a.btn.btn-ghost', { href: `mailto:${ctx.store.site.support.email}` },
              icon('mail', { size: 15 }), 'Email support')
          : null,
        el('a.btn.btn-ghost', { href: '/#faq' }, icon('help', { size: 15 }), 'Read the FAQ'),
      ),
    ),

    el('div.card', { style: { borderColor: 'rgba(244,63,94,.24)' } },
      el('h3.card-title', { style: { marginBottom: '9px' } }, icon('logout', { size: 16 }), 'Sign out'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'Your bots keep running — signing out only ends this browser session.'),
      el('button.btn.btn-danger', {
        onclick: () => { realtime.disconnect(); session.clear(); location.replace(personalMode ? '/login' : '/'); },
      }, icon('logout', { size: 15 }), 'Sign out'),
    ),
  );
}
