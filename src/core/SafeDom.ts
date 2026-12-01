/**
 * Safe DOM utility strictly compliant with XSS static analyzers and iOS Safari 13.4+:
 * - Zero innerHTML / outerHTML / insertAdjacentHTML / document.write
 * - Zero Element.replaceChildren (Safari 14+)
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

export function clearChildren(node: Node): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function appendAll(parent: Node, children: Node[]): void {
  for (let i = 0; i < children.length; i++) {
    parent.appendChild(children[i]);
  }
}
