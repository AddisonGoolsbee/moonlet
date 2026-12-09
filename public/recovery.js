const notice = document.getElementById('recovery');
const label = document.getElementById('recovery-reason');
const reasons = new Map();
document.getElementById('reload-game').onclick = () => location.reload();

export function recovery(key, text) {
  if (text) reasons.set(key, text);
  else reasons.delete(key);
  notice.hidden = reasons.size === 0;
  label.textContent = [...reasons.values()].at(-1) ?? '';
  if (!notice.hidden && document.pointerLockElement) document.exitPointerLock();
}
