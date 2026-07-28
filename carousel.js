function createCarousel(viewport, track, options){
  if(!viewport || !track) return;
  const direction = (options && options.direction) || 1;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouch = window.matchMedia('(pointer: coarse)').matches;

  if(prefersReduced){
    // Accessibility fallback: no auto-motion, just let the browser
    // handle horizontal scrolling natively.
    viewport.style.overflowX = 'auto';
    viewport.style.webkitMaskImage = 'none';
    viewport.style.maskImage = 'none';
    track.style.width = 'max-content';
    return;
  }

  // Performance: isolate the track's paint area so the browser doesn't
  // recompute layout/paint for the whole page on every transform update.
  track.style.willChange = 'transform';
  track.style.contain = 'layout paint';
  viewport.style.contain = 'layout paint'; // clip repaint to this box only

  // Performance: defer decoding (off the main thread) for every image in
  // the track. NOTE: do NOT use loading="lazy" here — clone/duplicate
  // items sit far outside the viewport by design (that's what makes the
  // loop seamless), and combined with contain:paint clipping them, the
  // browser can decide they're "never near viewport" and defer loading
  // them forever. That stalls measurement below and the carousel never
  // wraps around — it just scrolls off and disappears.
  track.querySelectorAll('img').forEach(img => {
    img.decoding = 'async';
    // If width/height aren't set in your markup, the browser can't
    // reserve space ahead of time, which causes layout shifts as
    // images load in. Set explicit width/height (or aspect-ratio in
    // CSS) on your <img> tags to avoid this.
  });

  // ---- config ----------------------------------------------------
  const BASE_SPEED = 0.45 * direction;   // px/frame idle autoplay drift
  const MAX_BOOST = 2.6;                 // extra px/frame at full cursor deflection
  const SPEED_LERP = 0.06;               // how fast actual speed eases to target speed
  const DEADZONE = 0.08;                 // fraction of half-width treated as "center, no push"

  // ---- state -------------------------------------------------------
  let setWidth = 0;             // px width of one full card set
  let position = 0;             // current scroll offset (px)
  let currentSpeed = BASE_SPEED;
  let targetSpeed = BASE_SPEED;
  let measurePending = false;

  function measure(){
    const setA = track.querySelectorAll('[data-set="a"]');
    if(!setA.length) return;
    const first = setA[0];
    const last = setA[setA.length - 1];
    const trackStyles = getComputedStyle(track);
    const gap = parseFloat(trackStyles.gap) || 0;
    setWidth = (last.offsetLeft + last.offsetWidth) - first.offsetLeft + gap;
  }

  // Performance: don't call measure() synchronously from multiple triggers.
  // Batch it into one rAF so image-load storms don't cause repeated
  // forced-reflow reads (offsetLeft/offsetWidth force layout).
  function scheduleMeasure(){
    if (measurePending) return;
    measurePending = true;
    requestAnimationFrame(() => {
      measure();
      measurePending = false;
    });
  }

  // Wait for images to finish loading (or fail) before first measure,
  // instead of measuring against not-yet-loaded (0-width) images.
  const imgs = Array.from(track.querySelectorAll('img'));
  let pending = imgs.length;
  if (pending === 0) {
    scheduleMeasure();
  } else {
    imgs.forEach(img => {
      if (img.complete) {
        pending--;
        if (pending === 0) scheduleMeasure();
      } else {
        img.addEventListener('load', onImgSettle, { once: true });
        img.addEventListener('error', onImgSettle, { once: true });
      }
    });
  }
  function onImgSettle(){
    pending--;
    if (pending <= 0) scheduleMeasure();
  }

  // Safety net: force a measure after 2s regardless of image load state,
  // so a single stuck/hanging image can never leave setWidth at 0 forever
  // (which would let position grow unbounded and scroll the carousel
  // off-screen with no wraparound).
  setTimeout(scheduleMeasure, 2000);

  // Recalculate on resize too, but debounced.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(scheduleMeasure, 150);
  }, { passive: true });

  function lerp(a, b, t){ return a + (b - a) * t; }

  // ---- desktop cursor-reactive speed --------------------------------
  function onMouseMove(e){
    if(isTouch) return;
    const rect = viewport.getBoundingClientRect();
    const relX = e.clientX - rect.left;                 // 0..width
    const half = rect.width / 2;
    let norm = (relX - half) / half;                    // -1 (left) .. 1 (right)
    norm = Math.max(-1, Math.min(1, norm));

    if(Math.abs(norm) < DEADZONE){
      targetSpeed = BASE_SPEED;                          // center = gentle drift
    } else {
      // Right side => push left (translateX grows more negative).
      // Left side  => push right (reverses direction).
      // NOT multiplied by `direction` — cursor position should feel
      // the same in screen-space for both rows; only their idle
      // autoplay direction differs.
      targetSpeed = BASE_SPEED + norm * MAX_BOOST;
    }
  }
  function onMouseLeave(){ targetSpeed = BASE_SPEED; }

  if(!isTouch){
    viewport.addEventListener('mousemove', onMouseMove, { passive: true });
    viewport.addEventListener('mouseleave', onMouseLeave, { passive: true });
  }

  // ---- touch / tablet swipe fallback ---------------------------------
  if(isTouch){
    let lastTouchX = 0;
    let swipeVelocity = 0;

    viewport.addEventListener('touchstart', (e) => {
      lastTouchX = e.touches[0].clientX;
      swipeVelocity = 0;
    }, { passive: true });

    viewport.addEventListener('touchmove', (e) => {
      const x = e.touches[0].clientX;
      const delta = lastTouchX - x;
      position += delta;
      swipeVelocity = delta;
      lastTouchX = x;
    }, { passive: true });

    viewport.addEventListener('touchend', () => {
      // Let swipe momentum decay into the normal autoplay speed.
      targetSpeed = BASE_SPEED + swipeVelocity * 0.3;
    }, { passive: true });
  }

  // Performance: pause the rAF loop entirely when the carousel scrolls
  // out of view, instead of burning a frame budget on an invisible
  // element every single frame.
  let isVisible = true;
  const io = new IntersectionObserver(([entry]) => {
    isVisible = entry.isIntersecting;
  }, { threshold: 0 });
  io.observe(viewport);

  // ---- main render loop ------------------------------------------------
  function tick(){
    if (isVisible) {
      currentSpeed = lerp(currentSpeed, targetSpeed, SPEED_LERP);
      position += currentSpeed;

      // Wrap position into [0, setWidth) so the loop never runs out —
      // this is what makes it feel infinite in both directions.
      if(setWidth > 0){
        position = ((position % setWidth) + setWidth) % setWidth;
      }

      track.style.transform = `translate3d(${-position}px, 0, 0)`;
    }
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}
