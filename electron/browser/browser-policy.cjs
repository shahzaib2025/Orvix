const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
const PATH_LIKE = /^(?:[\\/.]|[a-zA-Z]:[\\/])/;

/**
 * Browser addresses are deliberately narrower than shell paths. The in-app
 * browser is for web pages, not local files or privileged Chromium surfaces.
 */
function normalizeBrowserUrl(input) {
  const value = String(input ?? '').trim();
  if (!value) return 'about:blank';
  if (/^about:blank$/i.test(value)) return 'about:blank';
  if (PATH_LIKE.test(value)) throw new Error('Local paths are not browser URLs. Use the file preview for local files.');
  if (/^(?:file|chrome|devtools|view-source|javascript|data):/i.test(value)) throw new Error('Only HTTP and HTTPS pages are supported.');

  let candidate = value;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(candidate)) {
    candidate = `${LOCAL_HOST.test(candidate) ? 'http' : 'https'}://${candidate}`;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('Enter a valid web address.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only HTTP/HTTPS URLs without embedded credentials are supported.');
  }
  return url.href;
}

function isAllowedBrowserUrl(input) {
  try {
    normalizeBrowserUrl(input);
    return true;
  } catch {
    return false;
  }
}

module.exports = { normalizeBrowserUrl, isAllowedBrowserUrl };
