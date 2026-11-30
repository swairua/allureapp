/**
 * Routing helpers for hosts that cannot serve SPA deep links directly
 * (e.g. Render static sites). On those hosts we use HashRouter so the
 * browser only ever requests "/" from the server.
 */

export const isHashRoutingHost = (): boolean => {
  if (typeof window === 'undefined') return false;
  // `?hashRouting=1` is a test override for local verification.
  return window.location.hostname.endsWith('onrender.com') || window.location.search.includes('hashRouting=1');
};

/** Current app route, independent of BrowserRouter vs HashRouter. */
export const currentRoutePath = (): string => {
  if (typeof window === 'undefined') return '/';
  if (isHashRoutingHost()) {
    return window.location.hash.replace(/^#/, '') || '/';
  }
  return window.location.pathname;
};

/** Redirect to the login page using the active routing style. */
export const redirectToLogin = (reason?: string): void => {
  if (typeof window === 'undefined') return;
  const suffix = reason ? `?reason=${encodeURIComponent(reason)}` : '';
  if (isHashRoutingHost()) {
    window.location.hash = `#/login${suffix}`;
  } else {
    window.location.href = `/login${suffix}`;
  }
};
