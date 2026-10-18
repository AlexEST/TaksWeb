import type { DemoProfile } from '../demo';

/** What the static landing hands to the app: a chosen file or a demo profile. */
export type LandingRequest = { kind: 'file'; file: File } | { kind: 'demo'; profile: DemoProfile };

export interface LandingController {
  subscribe(listener: (request: LandingRequest) => void): () => void;
  /** Clears the file input so the same file can be chosen again after "Start over". */
  reset(): void;
}

/**
 * Wires the static drop zone: the "Choose file" button opens the hidden input (the drop zone works
 * by keyboard through this button, spec §10), drag-and-drop onto the zone, and the demo buttons.
 */
export function connectLanding(): LandingController {
  const listeners = new Set<(r: LandingRequest) => void>();
  const emit = (r: LandingRequest) => listeners.forEach((l) => l(r));

  const input = document.getElementById('file-input') as HTMLInputElement | null;
  const choose = document.getElementById('choose-file');
  const zone = document.getElementById('dropzone');
  const demoToggle = document.getElementById('demo-toggle');
  const demo = document.getElementById('demo');

  choose?.addEventListener('click', () => input?.click());
  input?.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) emit({ kind: 'file', file });
  });

  if (zone) {
    const over = (on: boolean) => zone.classList.toggle('is-over', on);
    zone.addEventListener('dragenter', (e) => { e.preventDefault(); over(true); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget as Node | null)) over(false);
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      over(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) emit({ kind: 'file', file });
    });
  }
  // A file dropped next to the zone must not navigate away from the page.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  demoToggle?.addEventListener('click', () => {
    const open = !demo?.classList.contains('is-open');
    demo?.classList.toggle('is-open', open);
    demoToggle.setAttribute('aria-expanded', String(open));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((b) => {
    b.addEventListener('click', () => emit({ kind: 'demo', profile: b.dataset.demo as DemoProfile }));
  });

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      if (input) input.value = '';
    },
  };
}
