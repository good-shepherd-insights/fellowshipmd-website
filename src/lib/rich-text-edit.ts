// Rich text in Live Preview. The page shows a Lexical field as HTML; editing
// it in place reads that HTML back into Lexical, and an edit made in the CMS
// form is drawn again from Lexical. Both directions cover the same small set
// of nodes, so only values made of them are editable on the page: anything
// else stays read-only here and is edited in the CMS form.

type LexicalNode = {
  type?: string;
  children?: LexicalNode[];
  text?: string;
  format?: number | string;
  tag?: string;
  listType?: string;
  fields?: { linkType?: string; url?: string; newTab?: boolean };
};

const NODES = new Set(["root", "paragraph", "heading", "list", "listitem", "link", "text", "linebreak"]);

/** The Lexical root of a rich text value, or undefined for anything else. */
export function lexicalRoot(value: unknown): LexicalNode | undefined {
  const root = (value as { root?: LexicalNode } | null)?.root;
  return root && root.type === "root" ? root : undefined;
}

/** Whether a Lexical value round-trips through the page's HTML (custom links only: internal ones point at documents). */
export function isRoundTrippable(node: LexicalNode | null | undefined): boolean {
  if (!node || !NODES.has(node.type ?? "")) return false;
  if (node.type === "link" && node.fields?.linkType !== "custom") return false;
  return (node.children ?? []).every(isRoundTrippable);
}

// Lexical text format bits and the tags that carry them.
const FORMATS: [number, string][] = [[1, "strong"], [2, "em"], [4, "s"], [8, "u"], [16, "code"], [32, "sub"], [64, "sup"]];
const FORMAT_OF: Record<string, number> = { STRONG: 1, B: 1, EM: 2, I: 2, S: 4, U: 8, CODE: 16, SUB: 32, SUP: 64 };
const element = { direction: null, format: "", indent: 0, version: 1 };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** HTML for a round-trippable Lexical value (the same markup the CMS renders for these nodes). */
export function lexicalToHtml(node: LexicalNode): string {
  const inner = () => (node.children ?? []).map(lexicalToHtml).join("");
  switch (node.type) {
    case "root": return `<div class="payload-richtext">${inner()}</div>`; // the CMS converter's wrapper
    case "paragraph": return `<p>${inner()}</p>`;
    case "heading": return `<${node.tag}>${inner()}</${node.tag}>`;
    case "list": return node.listType === "number" ? `<ol>${inner()}</ol>` : `<ul>${inner()}</ul>`;
    case "listitem": return `<li>${inner()}</li>`;
    case "linebreak": return "<br>";
    case "link": {
      const { url = "", newTab } = node.fields ?? {};
      return `<a href="${escape(url)}"${newTab ? ' target="_blank" rel="noopener"' : ""}>${inner()}</a>`;
    }
    case "text": {
      const format = typeof node.format === "number" ? node.format : 0;
      return FORMATS.reduce((html, [bit, tag]) => (format & bit ? `<${tag}>${html}</${tag}>` : html), escape(node.text ?? ""));
    }
    default: return "";
  }
}

function inline(parent: Node, format: number): unknown[] {
  return [...parent.childNodes].flatMap((node): unknown[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ? [{ type: "text", text: node.textContent, format, detail: 0, mode: "normal", style: "", version: 1 }] : [];
    }
    if (!(node instanceof HTMLElement)) return [];
    if (node.tagName === "BR") return [{ type: "linebreak", version: 1 }];
    if (node.tagName === "A") {
      return [{ ...element, type: "link", version: 3, fields: { linkType: "custom", newTab: node.getAttribute("target") === "_blank", url: node.getAttribute("href") ?? "" }, children: inline(node, format) }];
    }
    return inline(node, format | (FORMAT_OF[node.tagName] ?? 0));
  });
}

function blocks(parent: Node): unknown[] {
  const out: unknown[] = [];
  let loose: Node[] = [];
  // Text typed outside any block becomes a paragraph.
  const flush = () => {
    const holder = document.createElement("p");
    loose.forEach((node) => holder.append(node.cloneNode(true)));
    if (holder.textContent?.trim()) out.push({ ...element, type: "paragraph", textFormat: 0, textStyle: "", children: inline(holder, 0) });
    loose = [];
  };
  for (const node of parent.childNodes) {
    const tag = node instanceof HTMLElement ? node.tagName : "";
    if (tag === "P") {
      flush();
      out.push({ ...element, type: "paragraph", textFormat: 0, textStyle: "", children: inline(node, 0) });
    } else if (/^H[1-6]$/.test(tag)) {
      flush();
      out.push({ ...element, type: "heading", tag: tag.toLowerCase(), children: inline(node, 0) });
    } else if (tag === "UL" || tag === "OL") {
      flush();
      const items = [...node.childNodes].filter((child) => child instanceof HTMLElement && child.tagName === "LI");
      out.push({ ...element, type: "list", listType: tag === "OL" ? "number" : "bullet", start: 1, tag: tag.toLowerCase(), children: items.map((item, index) => ({ ...element, type: "listitem", value: index + 1, children: inline(item, 0) })) });
    } else if (tag === "DIV") {
      flush();
      out.push(...blocks(node));
    } else {
      loose.push(node);
    }
  }
  flush();
  return out;
}

/** The Lexical value of rich text edited on the page. */
export function htmlToLexical(root: HTMLElement): { root: unknown } {
  return { root: { ...element, type: "root", children: blocks(root) } };
}
