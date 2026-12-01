/**
 * Cleans LLM-produced SVG so it is safe to rasterise: strips scripts, event
 * handlers, foreignObject (taints canvas in WebKit) and external references.
 * Returns null when the markup does not parse as SVG.
 */
export function sanitizeSvg(raw: string, fallbackW: number, fallbackH: number): string | null {
  const start = raw.indexOf("<svg");
  const end = raw.lastIndexOf("</svg>");
  if (start < 0 || end < 0) return null;
  const markup = raw.slice(start, end + 6);
  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) return null;

  // SMIL animation runs on its own clock inside <img>, which would make frames
  // non-deterministic; Scenara animates parts itself (see sliceLayer).
  doc
    .querySelectorAll("script, foreignObject, iframe, image[href^='http'], use[href^='http'], animate, animateTransform, animateMotion, set")
    .forEach((n) => n.remove());
  const walk = (el: Element) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim().toLowerCase();
      if (name.startsWith("on")) el.removeAttribute(attr.name);
      else if ((name === "href" || name === "xlink:href") && !(value.startsWith("#") || value.startsWith("data:image/")))
        el.removeAttribute(attr.name);
    }
    for (const child of Array.from(el.children)) walk(child);
  };
  walk(root);

  root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  if (!root.getAttribute("viewBox")) {
    const w = parseFloat(root.getAttribute("width") ?? "") || fallbackW;
    const h = parseFloat(root.getAttribute("height") ?? "") || fallbackH;
    root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }
  // Explicit pixel size so <img> decoding has an intrinsic size in every engine.
  const vb = root.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    root.setAttribute("width", String(vb[2]));
    root.setAttribute("height", String(vb[3]));
  }
  return new XMLSerializer().serializeToString(root);
}

export interface LayerSlices {
  /** The layer with every animated part hidden. */
  base: string;
  /** For each part id: the layer with only that part visible (same viewBox, so it aligns with base). */
  parts: Record<string, string>;
  viewBox: [number, number, number, number];
}

const sliceCache = new Map<string, LayerSlices>();

/**
 * Splits a layer SVG into a static base plus one SVG per animated part, all
 * sharing the layer's viewBox. Parts whose id is not found are skipped.
 */
export function sliceLayer(svg: string, partIds: string[]): LayerSlices {
  const key = `${partIds.join(",")}\u0001${svg}`;
  const hit = sliceCache.get(key);
  if (hit) return hit;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const vb = (root.getAttribute("viewBox") ?? "0 0 100 100").split(/[\s,]+/).map(Number);
  const viewBox: [number, number, number, number] = [vb[0] || 0, vb[1] || 0, vb[2] || 100, vb[3] || 100];
  const found = partIds.filter((id) => doc.getElementById(id));
  const serialize = (d: Document) => new XMLSerializer().serializeToString(d.documentElement);

  const base = doc.cloneNode(true) as Document;
  for (const id of found) base.getElementById(id)?.setAttribute("display", "none");

  const parts: Record<string, string> = {};
  for (const id of found) {
    const d = doc.cloneNode(true) as Document;
    const target = d.getElementById(id)!;
    const keep = new Set<Element>();
    for (let e: Element | null = target; e; e = e.parentElement) keep.add(e);
    // Hide everything that is neither the part, one of its ancestors, nor inside it.
    const walk = (el: Element) => {
      for (const child of Array.from(el.children)) {
        if (child === target) continue;
        if (keep.has(child)) walk(child);
        else if (child.localName !== "defs") child.setAttribute("display", "none");
      }
    };
    walk(d.documentElement);
    parts[id] = serialize(d);
  }
  const result = { base: serialize(base), parts, viewBox };
  if (sliceCache.size > 500) sliceCache.clear();
  sliceCache.set(key, result);
  return result;
}
