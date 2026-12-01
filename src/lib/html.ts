/**
 * Makes model-written HTML scenes safe to show inside the app's own page and
 * deterministic to render: no scripts, handlers, external resources or
 * fixed positioning. Returns null when there is no usable root element.
 */
const DROP_TAGS = new Set(["script", "iframe", "object", "embed", "link", "meta", "base", "form", "input", "button", "textarea", "select", "video", "audio", "source", "track", "template", "noscript"]);
const URL_ATTRS = new Set(["href", "src", "srcset", "xlink:href", "poster", "action", "formaction", "data"]);

function safeUrl(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v.startsWith("#") || v.startsWith("data:image/") || (!v.includes(":") && !v.startsWith("//"));
}

function cleanCss(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "none(")
    .replace(/url\(\s*(['"]?)(?!data:image\/|#)[^)]*\1\s*\)/gi, "none")
    .replace(/position\s*:\s*fixed/gi, "position: absolute")
    .replace(/-webkit-text-security|behavior\s*:/gi, "");
}

export function sanitizeHtml(raw: string): string | null {
  const start = raw.indexOf("<");
  if (start < 0) return null;
  const doc = new DOMParser().parseFromString(`<body>${raw.slice(start)}</body>`, "text/html");
  const body = doc.body;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (DROP_TAGS.has(child.localName)) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith("on") || (URL_ATTRS.has(name) && !safeUrl(attr.value))) child.removeAttribute(attr.name);
        else if (name === "style") child.setAttribute("style", cleanCss(attr.value));
      }
      if (child.localName === "style") child.textContent = cleanCss(child.textContent ?? "");
      walk(child);
    }
  };
  walk(body);
  // One root element; wrap loose siblings so the scene is a single subtree.
  const roots = Array.from(body.children);
  if (!roots.length) return null;
  let root: Element;
  if (roots.length === 1 && roots[0].localName !== "style") root = roots[0];
  else {
    root = doc.createElement("div");
    root.className = "sc-scene";
    for (const r of roots) root.appendChild(r);
    body.appendChild(root);
  }
  if (!root.getAttribute("class") && !root.id) root.className = "sc-scene";
  return root.outerHTML;
}

export interface HtmlElementInfo {
  /** CSS selector that finds this element inside the scene root. */
  selector: string;
  label: string;
}

/** Named elements (id or data-name) the user can pick for element-only edits, outermost first. */
export function namedElements(html: string): HtmlElementInfo[] {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const out: HtmlElementInfo[] = [];
  const root = doc.body.firstElementChild;
  for (const el of Array.from(doc.body.querySelectorAll("[id],[data-name]"))) {
    // The root is "the whole scene", offered separately; gradient/clip ids inside <defs> are not pickable things.
    if (el.localName === "style" || el === root) continue;
    if (el.closest("defs, linearGradient, radialGradient, clipPath, mask, filter, pattern, symbol")) continue;
    const id = el.getAttribute("id");
    const name = el.getAttribute("data-name");
    out.push({ selector: id ? `#${CSS.escape(id)}` : `[data-name="${name}"]`, label: name ?? id ?? el.localName });
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * Replaces one element (by selector) inside the scene with new markup and
 * optionally appends CSS to the scene's <style>. Returns null if the
 * selector no longer matches.
 */
export function replaceElement(html: string, selector: string, newOuterHtml: string, extraCss?: string): string | null {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const root = doc.body.firstElementChild;
  const target = root?.querySelector(selector);
  if (!root || !target) return null;
  const tmp = doc.createElement("div");
  tmp.innerHTML = newOuterHtml;
  const fresh = tmp.firstElementChild;
  if (!fresh) return null;
  target.replaceWith(fresh);
  if (extraCss && extraCss.trim()) {
    let style = root.querySelector("style");
    if (!style) {
      style = doc.createElement("style");
      root.prepend(style);
    }
    style.textContent = `${style.textContent ?? ""}\n${extraCss}`;
  }
  return sanitizeHtml(root.outerHTML);
}
