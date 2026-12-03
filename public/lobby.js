import { ROOM_SETTINGS, EVENT_NAMES, ROOM_CODE } from '../shared/rooms.js';

const SETTINGS_KEY = 'moonlet.private';
const $ = (id) => document.getElementById(id);

const stack = document.querySelector('.start__stack');
const creator = $('private');
const sliders = $('private-sliders');
const chips = $('private-events');
const status = $('private-status');
const create = $('private-create');
const codeForm = $('code-form');
const codeInput = $('code-input');
const codeStatus = $('code-status');
const roomBar = $('room-bar');
const boardTitle = document.querySelector('.board__title');

function remembered() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? {};
  } catch {
    return {};
  }
}

const lite = new URLSearchParams(location.search).has('lite');
const roomUrl = (code) => `${location.origin}/?room=${code}${lite ? '&lite' : ''}`;

const saved = remembered();
const inputs = {};
for (const [key, spec] of Object.entries(ROOM_SETTINGS)) {
  const row = document.createElement('label');
  row.className = 'private__row';
  const name = document.createElement('span');
  name.className = 'private__name';
  name.textContent = spec.label;
  const value = document.createElement('b');
  value.className = 'private__value';
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: spec.min, max: spec.max, step: spec.step, value: saved[key] ?? spec.value, className: 'private__range' });
  input.dataset.setting = key;
  const show = () => {
    value.textContent = spec.show(Number(input.value));
    input.style.setProperty('--fill', `${((input.value - spec.min) / (spec.max - spec.min)) * 100}%`);
    if (key === 'events') chips.classList.toggle('is-off', Number(input.value) === 0);
  };
  input.addEventListener('input', show);
  row.append(name, value, input);
  sliders.append(row);
  inputs[key] = { input, show };
}

const savedEvents = Array.isArray(saved.eventList) ? new Set(saved.eventList) : null;
for (const [key, label] of Object.entries(EVENT_NAMES)) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'private__chip';
  chip.dataset.event = key;
  chip.textContent = label;
  chip.setAttribute('aria-pressed', String(savedEvents ? savedEvents.has(key) : true));
  chip.addEventListener('click', () => chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true')));
  chips.append(chip);
}
for (const { show } of Object.values(inputs)) show();

function chosen() {
  const settings = {};
  for (const [key, { input }] of Object.entries(inputs)) settings[key] = Number(input.value);
  settings.eventList = [...chips.children].filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.dataset.event);
  return settings;
}

function openCreator(open) {
  stack.classList.toggle('is-private', open);
  creator.hidden = !open;
  status.textContent = '';
  if (open) create.focus();
}

$('private-open').addEventListener('click', () => openCreator(true));
$('private-back').addEventListener('click', () => openCreator(false));

$('private-reset').addEventListener('click', () => {
  for (const [key, { input, show }] of Object.entries(inputs)) {
    input.value = ROOM_SETTINGS[key].value;
    show();
  }
  for (const chip of chips.children) chip.setAttribute('aria-pressed', 'true');
});

create.addEventListener('click', async () => {
  const settings = chosen();
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
  create.disabled = true;
  status.textContent = 'Building your world…';
  try {
    const res = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    location.href = roomUrl(body.code);
  } catch (err) {
    status.textContent = err.message || 'Could not reach the server.';
    create.disabled = false;
  }
});

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  codeStatus.textContent = '';
});

codeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = codeInput.value;
  if (!ROOM_CODE.test(code)) {
    codeStatus.textContent = 'Codes are 5 letters and digits';
    return;
  }
  const res = await fetch(`/api/rooms/${code}`, { cache: 'no-store' }).catch(() => null);
  if (res?.ok) location.href = roomUrl(code);
  else codeStatus.textContent = res ? 'No game has that code' : 'Could not reach the server';
});

$('room-copy').addEventListener('click', async (e) => {
  const button = e.currentTarget, url = roomUrl($('room-code').textContent);
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = 'Copied!';
  } catch {
    button.textContent = url;
  }
});

export const lobby = {
  setRoom(room) {
    stack.classList.toggle('is-room', Boolean(room));
    roomBar.hidden = !room;
    if (!room) return;
    $('room-code').textContent = room.code;
    $('room-summary').textContent = Object.entries(ROOM_SETTINGS).map(([key, spec]) => `${spec.label} ${spec.show(room.settings[key])}`).join(' · ');
    boardTitle.textContent = `Top explorers · ${room.code}`;
  },

  gone() {
    stack.classList.add('is-room', 'is-gone');
    roomBar.hidden = false;
    $('room-code').textContent = new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '';
    $('room-summary').textContent = 'This private game has ended, or the code is wrong.';
    $('room-leave').textContent = 'Play the public world';
  },
};
