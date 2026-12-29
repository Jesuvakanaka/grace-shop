// ZP-1673: the customer's last search on this website, kept for this visit only, so the search button brings them back
// to the same results at the same place. Nothing is sent anywhere.
const NAME = "sf.last-search";
type Last = { href: string; y: number; back?: boolean };

function read(): Last | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(NAME) ?? "null");
    return v && typeof v.href === "string" && v.href.startsWith("/") && !v.href.startsWith("//") && typeof v.y === "number" ? v : null;
  } catch {
    return null;
  }
}
function write(v: Last) {
  try {
    sessionStorage.setItem(NAME, JSON.stringify(v));
  } catch {
    /* private browsing: the search starts afresh */
  }
}

/** Leaving the results for a product. */
export const rememberSearch = () => write({ href: window.location.pathname + window.location.search, y: window.scrollY });

/** Where the search button goes: the last results, when there are any for this address. */
export function returnToSearch(searchHref: string): string {
  const last = read();
  if (!last || last.href.split("?")[0] !== searchHref) return searchHref;
  write({ ...last, back: true });
  return last.href;
}

/** The place to go back to, once, when the search button brought the customer here. */
export function takeReturnPlace(): number | null {
  const last = read();
  if (!last?.back) return null;
  write({ href: last.href, y: last.y });
  return last.href === window.location.pathname + window.location.search ? last.y : null;
}
