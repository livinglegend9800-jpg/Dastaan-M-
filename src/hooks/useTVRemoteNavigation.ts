import { useEffect, useRef } from 'react';

interface UseTVRemoteNavigationOptions {
  enabled?: boolean;
  onBack?: () => void;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 4 && rect.height > 4;
}

function getFocusableCandidates(): HTMLElement[] {
  const modalScopes = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [data-tv-scope="modal"]')
  ).filter(isElementVisible);
  const root: ParentNode =
    modalScopes.length > 0 ? modalScopes[modalScopes.length - 1] : document;

  const selector = [
    '[data-tv-focusable="true"]',
    'button:not([disabled])',
    'a[href]',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex="0"]',
  ].join(', ');

  const seen = new Set<HTMLElement>();
  const out: HTMLElement[] = [];
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    if (seen.has(el)) return;
    if (!isElementVisible(el)) return;
    seen.add(el);
    out.push(el);
  });
  return out;
}

export function useTVRemoteNavigation({
  enabled = true,
  onBack,
}: UseTVRemoteNavigationOptions = {}) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const lastMoveAtRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const clearTvMode = () => {
      document.documentElement.classList.remove('tv-nav-active');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key;
      const isArrow =
        key === 'ArrowUp' ||
        key === 'ArrowDown' ||
        key === 'ArrowLeft' ||
        key === 'ArrowRight';
      const isBackKey =
        key === 'Backspace' ||
        key === 'Escape' ||
        key === 'GoBack' ||
        key === 'BrowserBack';
      const isSelectKey = key === 'Enter' || key === 'Select';

      if (!isArrow && !isBackKey && !isSelectKey) return;

      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName?.toLowerCase() || '';
      const isTextField =
        tag === 'textarea' ||
        (tag === 'input' &&
          !['range', 'checkbox', 'radio', 'button', 'submit'].includes(
            (activeEl as HTMLInputElement).type
          ));

      // Handle Backspace / Escape cleanly without breaking text editing
      if (isBackKey) {
        if (isTextField && key === 'Backspace') return;
        if (onBackRef.current) {
          e.preventDefault();
          document.documentElement.classList.add('tv-nav-active');
          onBackRef.current();
        }
        return;
      }

      // Let Enter activate non-native focusable cards smoothly
      if (isSelectKey) {
        if (
          activeEl &&
          activeEl.getAttribute('data-tv-focusable') === 'true' &&
          tag !== 'button' &&
          tag !== 'a' &&
          tag !== 'input' &&
          tag !== 'select'
        ) {
          e.preventDefault();
          document.documentElement.classList.add('tv-nav-active');
          activeEl.click();
        }
        return;
      }

      // Let range sliders handle Left/Right, and text inputs handle Left/Right cursor
      if ((isTextField || (tag === 'input' && (activeEl as HTMLInputElement).type === 'range')) && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        return;
      }

      // Inside VideoPlayerModal, let the player's own handler manage playback seek when nothing else is focused
      if (activeEl?.closest('[data-player-viewport="true"]')) {
        return;
      }

      // Throttle rapid held-key repeats to enforce 1 deterministic step per press
      const now = Date.now();
      if (e.repeat && now - lastMoveAtRef.current < 165) {
        e.preventDefault();
        return;
      }

      const candidates = getFocusableCandidates();
      if (candidates.length === 0) return;

      e.preventDefault();
      document.documentElement.classList.add('tv-nav-active');

      const currentIndex = activeEl ? candidates.indexOf(activeEl) : -1;
      if (currentIndex === -1 || !activeEl) {
        const first = candidates[0];
        first.focus({ preventScroll: true });
        first.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        lastMoveAtRef.current = now;
        return;
      }

      const currRect = activeEl.getBoundingClientRect();
      const currCx = currRect.left + currRect.width / 2;
      const currCy = currRect.top + currRect.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Number.POSITIVE_INFINITY;

      for (const cand of candidates) {
        if (cand === activeEl) continue;
        const r = cand.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = cx - currCx;
        const dy = cy - currCy;

        let primary = 0;
        let perp = 0;
        if (key === 'ArrowRight') {
          if (dx <= 6) continue;
          primary = dx;
          perp = Math.abs(dy);
        } else if (key === 'ArrowLeft') {
          if (dx >= -6) continue;
          primary = -dx;
          perp = Math.abs(dy);
        } else if (key === 'ArrowDown') {
          if (dy <= 6) continue;
          primary = dy;
          perp = Math.abs(dx);
        } else if (key === 'ArrowUp') {
          if (dy >= -6) continue;
          primary = -dy;
          perp = Math.abs(dx);
        }

        // Strongly favor items aligned on the travel axis so focus never jumps wildly
        const score = primary + perp * 2.4;
        if (score < bestScore) {
          bestScore = score;
          best = cand;
        }
      }

      if (best) {
        lastMoveAtRef.current = now;
        best.focus({ preventScroll: true });
        best.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', clearTvMode, { passive: true });
    window.addEventListener('touchstart', clearTvMode, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', clearTvMode);
      window.removeEventListener('touchstart', clearTvMode);
    };
  }, [enabled]);
}
