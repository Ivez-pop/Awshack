export interface MotionKit {
  live: boolean;
  box: (element: Element) => { x: number; y: number; w: number; h: number };
  set: (element: HTMLElement, vars: Record<string, string | number>) => void;
  measure: (fn: () => void) => void;
  scene: (id: string, fn: () => void) => void;
  wheel?: {
    stop: () => void;
    start: () => void;
  };
}

declare global {
  interface Window {
    motionKit?: MotionKit;
    motionReady?: Promise<void>;
  }
}

export function initMotionKit(): () => void {
  const cleanups: Array<() => void> = [];

  if (
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches &&
    CSS.supports('animation-timeline: view()')
  ) {
    document.documentElement.setAttribute('data-8b-live', '');
  }

  const live = document.documentElement.hasAttribute('data-8b-live');
  const measures = new Set<() => void>();
  let queued = false;

  const run = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      console.error('[motion-kit] measure failed', error);
    }
  };

  const realign = () => {
    document.getAnimations().forEach((animation) => {
      if (
        animation.timeline &&
        animation.timeline !== document.timeline &&
        animation.playState === 'running'
      ) {
        animation.pause();
        animation.play();
      }
    });
  };

  const remeasure = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      measures.forEach(run);
      realign();
    });
  };

  const kit: MotionKit = {
    live,
    box(element: Element) {
      if (!(element instanceof HTMLElement)) {
        const r = element.getBoundingClientRect();
        return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
      }
      let x = 0;
      let y = 0;
      let node: HTMLElement | null = element;
      while (node) {
        x += node.offsetLeft;
        y += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      return { x, y, w: element.offsetWidth, h: element.offsetHeight };
    },
    set(element: HTMLElement, vars: Record<string, string | number>) {
      for (const [name, value] of Object.entries(vars)) {
        element.style.setProperty(name, String(value));
      }
    },
    measure(fn: () => void) {
      if (!live) return;
      measures.add(fn);
      run(fn);
    },
    scene(id: string, fn: () => void) {
      if (!live) return;
      try {
        fn();
      } catch (error) {
        console.error(`[motion-kit] scene ${id} failed; its section stays static`, error);
      }
    },
  };

  window.motionKit = kit;

  if (!live) {
    window.motionReady = Promise.resolve();
    return () => {};
  }

  const number = () => {
    document.querySelectorAll('[data-8b-items]').forEach((group) => {
      const selector = group.getAttribute('data-8b-items');
      if (!selector) return;
      let items: Element[];
      try {
        items = [...group.querySelectorAll(selector)];
      } catch {
        return;
      }
      items.forEach((item, index) => {
        if (item instanceof HTMLElement) {
          item.style.setProperty('--i', String(index));
          item.style.setProperty('--n', String(items.length));
        }
      });
    });
  };

  number();
  measures.add(number);
  requestAnimationFrame(realign);

  const resizeObserver = new ResizeObserver(remeasure);
  resizeObserver.observe(document.body);
  cleanups.push(() => resizeObserver.disconnect());

  document.fonts?.ready.then(remeasure);
  window.addEventListener('load', remeasure);
  cleanups.push(() => window.removeEventListener('load', remeasure));

  window.motionReady = (document.fonts?.ready ?? Promise.resolve()).then(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  );

  // Smooth wheel scrolling
  if (window.matchMedia('(pointer: fine)').matches) {
    let target = window.scrollY;
    let current = window.scrollY;
    let last = 0;
    let running = false;
    let paused = false;

    const inner = (node: EventTarget | null, dy: number) => {
      let el = node instanceof HTMLElement ? node : null;
      for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight) {
          continue;
        }
        if (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) {
          return true;
        }
      }
      return false;
    };

    const step = (now: number) => {
      current += (target - current) * (1 - Math.exp(-5.3 * Math.min(0.05, (now - last) / 1000)));
      last = now;
      if (Math.abs(target - current) < 0.5) current = target;
      window.scrollTo({ top: current, behavior: 'instant' as ScrollBehavior });
      if (current !== target) requestAnimationFrame(step);
      else running = false;
    };

    const onWheel = (event: WheelEvent) => {
      if (
        paused ||
        event.ctrlKey ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
        inner(event.target, event.deltaY)
      ) {
        return;
      }
      event.preventDefault();
      if (!running) target = current = window.scrollY;
      const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1;
      target = Math.max(
        0,
        Math.min(document.documentElement.scrollHeight - window.innerHeight, target + event.deltaY * unit * 0.95)
      );
      if (!running) {
        running = true;
        last = performance.now();
        requestAnimationFrame(step);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    cleanups.push(() => window.removeEventListener('wheel', onWheel));
    kit.wheel = {
      stop() {
        paused = true;
      },
      start() {
        paused = false;
      },
    };
  }

  // Reveal on scroll ([data-8b-motion])
  {
    const at = (element: Element) => {
      const own = /^(\d{1,3}(?:\.\d+)?)%$/.exec((element.getAttribute('data-8b-enter') || '').trim());
      return own && +own[1] <= 100 ? +own[1] / 100 : 0.88;
    };
    let pending = [...document.querySelectorAll('[data-8b-motion]')].map((element) => ({
      element,
      y: 0,
      at: at(element),
    }));
    let scrollQueued = false;
    const check = () => {
      scrollQueued = false;
      pending = pending.filter((item) => {
        if (item.y > window.scrollY + window.innerHeight * item.at) return true;
        item.element.classList.add('is-in');
        return false;
      });
    };
    const queue = () => {
      if (!scrollQueued) {
        scrollQueued = true;
        requestAnimationFrame(check);
      }
    };
    kit.measure(() => {
      pending.forEach((item) => {
        item.y = kit.box(item.element).y;
      });
      queue();
    });
    window.addEventListener('scroll', queue, { passive: true });
    cleanups.push(() => window.removeEventListener('scroll', queue));
  }

  // Text splitting ([data-8b-split])
  {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      '.line{display:block;overflow:clip;padding-block:.12em;margin-block:-.12em}.line:not(:last-child){margin-bottom:0}.line+.line{margin-top:-.24em}.line+.line>.line__in{text-indent:0}:where(h1,h2,h3,h4,h5,h6,p,div,blockquote,figcaption,dd,dt):where([data-8b-split="lines"]:has(>.line)){display:flow-root}.line__in{display:block}.kit-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}'
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const sources = new WeakMap<Element, string>();
    const widths = new WeakMap<Element, number>();
    const graphemes =
      typeof Intl.Segmenter === 'function'
        ? (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((p) => p.segment)
        : (text: string) => [...text];
    const span = (className: string, text?: string) => {
      const el = document.createElement('span');
      el.className = className;
      if (text != null) el.textContent = text;
      return el;
    };
    const split = (element: HTMLElement) => {
      const mode = element.getAttribute('data-8b-split');
      if (sources.has(element)) element.innerHTML = sources.get(element)!;
      else sources.set(element, element.innerHTML);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const texts: Text[] = [];
      while (walker.nextNode()) texts.push(walker.currentNode as Text);
      let index = 0;
      for (const node of texts) {
        const fragment = document.createDocumentFragment();
        for (const piece of node.data.split(/(\s+)/)) {
          if (!piece) continue;
          if (/^\s+$/.test(piece)) {
            fragment.append(piece);
            continue;
          }
          const word = span('w');
          if (mode === 'chars') {
            word.setAttribute('aria-hidden', 'true');
            for (const ch of graphemes(piece)) {
              const c = span('c', ch);
              c.style.setProperty('--i', String(index++));
              word.append(c);
            }
          } else {
            word.textContent = piece;
            if (mode === 'words') word.style.setProperty('--i', String(index++));
          }
          fragment.append(word);
        }
        node.replaceWith(fragment);
      }
      if (mode === 'chars') {
        element.append(span('kit-sr', (element.textContent || '').replace(/\s+/g, ' ').trim()));
      }
      if (mode === 'lines') {
        const lines: ChildNode[][] = [];
        let top: number | null = null;
        for (const child of [...element.childNodes]) {
          const probe = child.nodeType === 1 ? (child as Element) : null;
          const at: number | null = probe ? probe.getBoundingClientRect().top : top;
          if (probe && (top === null || (at !== null && Math.abs(at - top) > 2))) {
            lines.push([]);
            top = at;
          }
          if (!lines.length) lines.push([]);
          lines.at(-1)!.push(child);
        }
        lines.forEach((nodes, i) => {
          const line = span('line');
          const innerEl = span('line__in');
          line.style.setProperty('--i', String(i));
          nodes[0].before(line);
          innerEl.append(...nodes);
          line.append(innerEl);
        });
        index = lines.length;
        widths.set(element, element.clientWidth);
      }
      element.style.setProperty('--n', String(index));
    };

    const pending: HTMLElement[] = [];
    let busy = false;
    const drain = () => {
      if (busy) return;
      const el = pending.shift();
      if (!el) return;
      busy = true;
      setTimeout(() => {
        try {
          split(el);
        } catch (error) {
          console.error('[motion-kit] split failed', error);
        }
        busy = false;
        drain();
      }, 0);
    };

    const near = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          near.unobserve(entry.target);
          pending.push(entry.target as HTMLElement);
          drain();
        }),
      { rootMargin: '100% 0px 100% 0px' }
    );

    (document.fonts?.ready ?? Promise.resolve()).then(() => {
      document.querySelectorAll('[data-8b-split]').forEach((el) => near.observe(el));
    });
    cleanups.push(() => near.disconnect());

    kit.measure(() => {
      document.querySelectorAll('[data-8b-split="lines"]').forEach((el) => {
        if (sources.has(el) && widths.get(el) !== el.clientWidth) {
          pending.push(el as HTMLElement);
          drain();
        }
      });
    });
  }

  // Pause offscreen infinite animations
  {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('[data-8b-off],[data-8b-off]::before,[data-8b-off]::after{animation-play-state:paused!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const watch = new IntersectionObserver((entries) =>
      entries.forEach((entry) => entry.target.toggleAttribute('data-8b-off', !entry.isIntersecting))
    );
    const watched = new WeakSet<Element>();
    const scan = () => {
      document.getAnimations().forEach((animation) => {
        const effect = animation.effect as KeyframeEffect | null;
        const element = effect?.target;
        if (
          !element ||
          watched.has(element) ||
          effect?.getTiming().iterations !== Infinity ||
          animation.timeline !== document.timeline
        ) {
          return;
        }
        watched.add(element);
        watch.observe(element);
      });
    };
    scan();
    window.addEventListener('load', scan);
    document.addEventListener('animationstart', scan, true);
    cleanups.push(() => {
      watch.disconnect();
      window.removeEventListener('load', scan);
      document.removeEventListener('animationstart', scan, true);
    });
  }

  // Scene scripts
  kit.scene('hero', () => {
    const hero = document.getElementById('hero');
    const aperture = hero?.querySelector('.hero__aperture');
    if (!hero || !aperture) return;
    const sections = () =>
      [...document.querySelectorAll('[data-8b-section]')].filter(
        (section) => section.getAttribute('data-8b-section') !== 'navigation'
      );
    kit.measure(() => {
      const order = sections();
      const next = order[order.indexOf(hero) + 1];
      const target = next && next.id === 'statement' ? next.querySelector('.statement__dot') : null;
      if (!target) {
        kit.set(hero, { '--hero-dx': '0px', '--hero-dy': '0px', '--hero-s': '1' });
        return;
      }
      const from = kit.box(aperture);
      const to = kit.box(target);
      kit.set(hero, {
        '--hero-dx': `${(to.x + to.w / 2 - from.x - from.w / 2).toFixed(2)}px`,
        '--hero-dy': `${(to.y + to.h / 2 - from.y - from.h / 2).toFixed(2)}px`,
        '--hero-s': (to.w / from.w).toFixed(4),
      });
    });
  });

  kit.scene('work', () => {
    const work = document.getElementById('work');
    const stage = work?.querySelector('.work__stage');
    const frame = work?.querySelector('.work__window');
    const track = work?.querySelector('.work__track') as HTMLElement | null;
    if (!work || !stage || !frame || !track) return;
    const left = (element: HTMLElement | null) => {
      let x = 0;
      for (let node = element; node; node = node.offsetParent as HTMLElement | null) x += node.offsetLeft;
      return x;
    };
    kit.measure(() => {
      const run = Math.max(
        0,
        track.offsetWidth - (work.clientWidth - 2 * parseFloat(getComputedStyle(stage).paddingLeft))
      );
      kit.set(work, { '--run': `${Math.round(run)}px`, '--work-run': `${run.toFixed(2)}px` });
      const radius = window.innerWidth < 700 ? window.innerWidth * 2.1 : window.innerWidth * 0.95;
      const origin = left(frame as HTMLElement);
      track.querySelectorAll<HTMLElement>('.case').forEach((card) => {
        const offset = origin + card.offsetLeft + card.offsetWidth / 2 - run - window.innerWidth / 2;
        const angle = offset / radius;
        kit.set(card, {
          '--work-x': `${(radius * Math.sin(angle) - offset).toFixed(2)}px`,
          '--work-y': `${(radius * (1 - Math.cos(angle))).toFixed(2)}px`,
          '--work-r': `${((angle * 180) / Math.PI).toFixed(3)}deg`,
        });
      });
    });
  });

  kit.scene('again', () => {
    const again = document.getElementById('again');
    const stage = again?.querySelector('.again__stage') as HTMLElement | null;
    const head = again?.querySelector('.again__head') as HTMLElement | null;
    const wheel = again?.querySelector('.again__wheel');
    if (!again || !stage || !head || !wheel) return;
    kit.measure(() => {
      const count = wheel.querySelectorAll('.partner').length;
      const width = window.innerWidth;
      const height = stage.offsetHeight;
      const headBottom = head.offsetTop + head.offsetHeight;
      const room = height - headBottom - window.innerHeight * 0.04;
      const card = Math.max(180, Math.min(width * (width < 700 ? 0.7 : 0.28), (room - 32) / 1.25));
      const arcTop = headBottom + Math.max(28, (room - card * 1.25) * 0.4);
      const radius = Math.max(width * 0.95, card * 3.3);
      const step = (2 * Math.asin((card + Math.max(18, width * 0.024)) / (2 * radius)) * 180) / Math.PI;
      kit.set(again, {
        '--card': `${card.toFixed(1)}px`,
        '--radius': `${radius.toFixed(1)}px`,
        '--step': `${step.toFixed(3)}deg`,
        '--arc-top': `${arcTop.toFixed(1)}px`,
        '--spin': `${Math.round(count * window.innerHeight * 0.42)}px`,
        '--again-from': `${(step * 0.55).toFixed(3)}deg`,
        '--again-to': `${(-(count - 0.45) * step).toFixed(3)}deg`,
        '--again-swing-r': `${Math.max(
          4,
          (Math.asin(Math.min(1, (width * 0.3) / radius)) * 180) / Math.PI - step * 0.55
        ).toFixed(3)}deg`,
        '--again-swing-y': `${(-(arcTop - 40)).toFixed(2)}px`,
      });
    });
  });

  kit.scene('studio', () => {
    const collage = document.querySelector('#studio .studio__collage') as HTMLElement | null;
    if (!collage) return;
    const tilt = [-8, 6, -4, 9, -6];
    kit.measure(() => {
      const shots = [...collage.querySelectorAll<HTMLElement>('.shot')];
      const total = 1 + (shots.length - 1) * 0.08;
      const cx = collage.offsetWidth / 2;
      const cy = Math.min(collage.offsetHeight / 2, window.innerHeight * 0.45);
      shots.forEach((shot, index) => {
        const a = ((shots.length - 1 - index) * 0.08) / total;
        kit.set(shot, {
          '--studio-x': `${(cx - shot.offsetLeft - shot.offsetWidth / 2).toFixed(2)}px`,
          '--studio-y': `${(cy - shot.offsetTop - shot.offsetHeight / 2).toFixed(2)}px`,
          '--studio-tilt': `${tilt[index % tilt.length]}deg`,
          '--studio-a': a.toFixed(5),
          '--studio-b': (a + 1 / total).toFixed(5),
        });
      });
    });
  });

  kit.scene('footer', () => {
    const footer = document.getElementById('footer');
    const aperture = footer?.querySelector('.footer__aperture') as HTMLElement | null;
    const period = footer?.querySelector('.footer__period') as HTMLElement | null;
    if (!footer || !aperture || !period) return;
    kit.measure(() =>
      kit.set(footer, { '--footer-dot': (period.offsetWidth / aperture.offsetWidth).toFixed(4) })
    );
  });

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
