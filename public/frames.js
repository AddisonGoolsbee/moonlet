export function runFrames(tick, fault, paused, schedule = requestAnimationFrame, delay = setTimeout) {
  let failures = 0;
  function frame(now) {
    try {
      tick(now);
    } catch (error) {
      failures++;
      try {
        fault(error);
      } finally {
        if (failures >= 3) {
          delay(() => schedule(frame), 1000);
          if (failures === 3) paused(true);
        } else schedule(frame);
      }
      return;
    }
    schedule(frame);
    if (failures >= 3) paused(false);
    failures = 0;
  }
  schedule(frame);
}
