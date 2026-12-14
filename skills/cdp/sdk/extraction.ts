import type { CallOptions } from './page.ts';

export type ReadOptions = CallOptions & {
  selector?: string; nav?: boolean; scroll?: number; maxChars?: number;
};
export type ReadResult = { url: string; title: string; text: string; truncated: boolean; folded: number };
export type Fields = Record<string, string>;
export type Field = {
  label: string; type: string; name: string; required: boolean; invalid: boolean;
  disabled: boolean; options?: string[]; submit: boolean;
};

// Serialized into an isolated world. Keep this function self-contained.
export async function extract(mode: string, options: ReadOptions & { fields?: Fields; limit?: number }) {
  const { selector, fields, limit = 500, maxChars = 50000, scroll = 0 } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000 ||
      !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 200000 ||
      !Number.isInteger(scroll) || scroll < 0 || scroll > 30) throw Error('invalid_limits');
  const root = () => {
    const el = selector ? document.querySelector(selector) : document.body;
    if (!el) throw Error('selector_missing');
    return el;
  };
  const ignore = 'script,style,template,noscript,input,textarea,[hidden],[aria-hidden=true],[data-private],[data-sensitive]';
  const nav = 'nav,[role=navigation]';
  let folded = 0;
  function text(el: Element, fold = false) {
    const chunks: string[] = [];
    function walk(node: Node) {
      if (node.nodeType === Node.TEXT_NODE) { chunks.push(node.textContent ?? ''); return; }
      if (!(node instanceof Element) || node.matches(ignore)) return;
      if (fold && node.matches(nav)) { folded++; return; }
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
      const block = !style.display.startsWith('inline') || node.tagName === 'BR';
      if (block) chunks.push('\n');
      node.childNodes.forEach(walk);
      if (block) chunks.push('\n');
    }
    if (!el.closest(ignore)) walk(el);
    return chunks.join('').replace(/[ \t\r\f]+/g,' ').replace(/ *\n[ \n]*/g,'\n').trim();
  }
  function bounded<T>(value: T) {
    if (JSON.stringify(value).length > 1000000) throw Error('output_limit');
    return value;
  }
  if (mode === 'read') {
    let content = text(root(), !options.nav);
    for (let i = 0; i < scroll && content.length < maxChars; i++) {
      const el = root();
      if (selector && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
      else window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise(resolve => setTimeout(resolve, 300));
      folded = 0;
      const next = text(root(), !options.nav);
      if (next === content) break;
      content = next;
    }
    return { url: location.href, title: document.title.slice(0,512), text: content.slice(0,maxChars),
      truncated: content.length > maxChars, folded };
  }
  if (mode === 'data') {
    const values = [];
    for (const el of Array.from((selector ? root() : document).querySelectorAll('script[type="application/json"],script[type="application/ld+json"]')).slice(0,limit)) {
      if (el.closest('[data-private],[data-sensitive]')) continue;
      const raw = el.textContent ?? '';
      if (raw.length > 1000000) throw Error('output_limit');
      try { values.push(JSON.parse(raw)); } catch { continue; }
    }
    return bounded(values);
  }
  if (mode === 'links') {
    return bounded(Array.from(root().querySelectorAll('a[href]')).slice(0,limit)
      .filter(el => !el.closest(ignore)).map(el => ({ text: text(el), url: (el as HTMLAnchorElement).href })));
  }
  if (mode === 'form') {
    type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;
    return bounded(Array.from(root().querySelectorAll<Control>('input:not([type=hidden]),textarea,select,button'))
      .slice(0,limit).map(el => ({
        label: el.getAttribute('aria-label') || Array.from(el.labels ?? []).map(l => text(l)).join(' ') ||
          text(el) || el.getAttribute('placeholder') || '',
        type: el.type, name: el.name, required: el.matches(':required'), disabled: el.matches(':disabled'),
        invalid: el.matches(':invalid,[aria-invalid=true]'), submit: el.type === 'submit' || el.type === 'image',
        options: el instanceof HTMLSelectElement ? Array.from(el.options, o => o.label) : undefined
      })));
  }
  if (!selector) throw Error('selector_missing');
  const rows = Array.from(document.querySelectorAll(selector)).slice(0,limit);
  return bounded(rows.map(row => {
    if (!fields) return Array.from(row.querySelectorAll('th,td'), cell => text(cell));
    return Object.fromEntries(Object.entries(fields).map(([key,spec]) => {
      const attr = spec.match(/@([\w:-]+)$/)?.[1];
      const css = attr ? spec.slice(0,-attr.length-1) : spec;
      const el = !css || css === ':scope' ? row : row.querySelector(css);
      if (!el || el.closest(ignore) || attr?.toLowerCase() === 'value') return [key,null];
      if (!attr) return [key,text(el)];
      const raw = el.getAttribute(attr);
      if (raw !== null && ['src','href'].includes(attr)) {
        try { return [key,new URL(raw,document.baseURI).href]; } catch {}
      }
      return [key,raw];
    }));
  }));
}

export function deduplicate(pages: ReadResult[]) {
  const seen = new Set<string>();
  for (const page of pages) {
    const lines = page.text.split('\n');
    page.text = lines.filter(line => !seen.has(line)).join('\n');
    for (const line of lines) seen.add(line);
  }
}
