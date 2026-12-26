export function escapeMarkdownLinkLabel(label: string) {
  return label.replace(/[\\[\]]/g, '\\$&');
}
