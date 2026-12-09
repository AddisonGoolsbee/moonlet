import { audio } from '../../public/audio.js';

const $ = (id) => document.getElementById(id);
let repeating = null;

function stop() {
  if (!repeating) return;
  clearInterval(repeating.timer);
  repeating.button.setAttribute('aria-pressed', 'false');
  repeating = null;
}

function fire(name) {
  audio.unlock();
  audio.play(name, { volume: +$('volume').value });
}

audio.setMusicVolume(0);
$('mood').append(new Option('off', ''));
for (const mood of audio.moods) $('mood').append(new Option(mood, mood));
$('mood').onchange = () => {
  audio.unlock();
  const mood = $('mood').value;
  audio.setMusicVolume(mood ? 1 : 0);
  if (mood) audio.setMusic(mood);
};
$('master').oninput = () => audio.setVolume(+$('master').value);
$('rate').onchange = () => { if (repeating) { const { name, button } = repeating; stop(); repeat(name, button); } };

function repeat(name, button) {
  const same = repeating?.name === name;
  stop();
  if (same) return;
  fire(name);
  repeating = { name, button, timer: setInterval(() => fire(name), 1000 / +$('rate').value) };
  button.setAttribute('aria-pressed', 'true');
}

for (const name of audio.names) {
  const row = document.createElement('div'), play = document.createElement('button'), loop = document.createElement('button');
  row.className = 'row';
  play.textContent = name;
  play.className = 'play';
  play.onclick = () => fire(name);
  loop.textContent = 'Repeat';
  loop.setAttribute('aria-pressed', 'false');
  loop.onclick = () => repeat(name, loop);
  row.append(play, loop);
  $('list').append(row);
}

$('filter').oninput = () => {
  const q = $('filter').value.toLowerCase();
  for (const row of $('list').children) row.hidden = !row.firstChild.textContent.toLowerCase().includes(q);
};
window.addEventListener('pointerdown', () => audio.unlock());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); });
