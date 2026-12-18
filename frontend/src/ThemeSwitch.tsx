import { useEffect, useState } from 'react'

type Theme = 'light' | 'dark';

const deviceDark = window.matchMedia('(prefers-color-scheme: dark)');

// The page's background in each mode, for the phone's browser bar. The same
// two colors are --bg in index.css, and the theme-color tags and the script
// in index.html: change all four together.
const BAR_COLORS: Record<Theme, string> = { light: '#f6efe4', dark: '#1a1416' };

// The choice is kept on <html> as data-theme, where index.html puts it back
// before the page draws. No choice means the device's setting decides.
function savedChoice(): Theme | null {
  const theme = document.documentElement.dataset.theme;
  return theme === 'light' || theme === 'dark' ? theme : null;
}

function applyChoice(choice: Theme | null) {
  if (choice) document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  // Each bar color in index.html is for one device setting. A choice
  // overrides both; no choice puts each back to its own.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = BAR_COLORS[choice ?? (meta.media.includes('dark') ? 'dark' : 'light')];
  }
}

function save(choice: Theme | null) {
  applyChoice(choice);
  try {
    if (choice) localStorage.setItem('theme', choice);
    else localStorage.removeItem('theme');
  } catch {
    // Storage can be blocked. The choice still holds until the page closes.
  }
}

// Light or dark mode. Switching back to whatever the device uses forgets the
// choice, so the page follows the device again if its setting changes.
export function ThemeSwitch() {
  const [choice, setChoice] = useState(savedChoice);
  const [isDeviceDark, setIsDeviceDark] = useState(deviceDark.matches);

  useEffect(() => {
    const onChange = (event: MediaQueryListEvent) => setIsDeviceDark(event.matches);
    deviceDark.addEventListener('change', onChange);
    return () => deviceDark.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      // A null key means the other tab cleared all of localStorage.
      if (event.key !== 'theme' && event.key !== null) return;
      let theme: string | null;
      try {
        if (event.storageArea !== localStorage) return;
        // A newer choice may already have replaced the one in this event.
        theme = localStorage.getItem('theme');
      } catch {
        return;
      }
      const next = theme === 'light' || theme === 'dark' ? theme : null;
      applyChoice(next);
      setChoice(next);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const isDark = choice ? choice === 'dark' : isDeviceDark;

  function toggle() {
    const next: Theme = isDark ? 'light' : 'dark';
    const newChoice = (next === 'dark') === isDeviceDark ? null : next;
    save(newChoice);
    setChoice(newChoice);
  }

  return (
    <button
      type="button"
      className="theme-switch"
      aria-label="Dark mode"
      aria-pressed={isDark}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggle}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {isDark
          ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>
          : <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />}
      </svg>
    </button>
  );
}
