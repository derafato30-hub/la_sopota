const DEVICE_ID_KEY = 'lasopota_device_id';

function simpleHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function getOrCreateDeviceId() {
  if (typeof window === 'undefined') return 'DEV-SERVER';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.startsWith('DEV-')) {
      return existing;
    }
    const traits = [
      navigator.userAgent || '',
      navigator.language || '',
      `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      String(navigator.hardwareConcurrency || 0)
    ].join('|');

    const traitHash = simpleHash(traits).slice(0, 4);
    const randPart = Math.random().toString(36).substring(2, 6).toUpperCase();
    const id = `DEV-${traitHash}-${randPart}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'DEV-FALLBACK';
  }
}
