// localStorage, when the browser allows it (private modes and blocked storage make it missing or throw).

/** The page's localStorage, or null when there is none or it may not be used. */
export function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
