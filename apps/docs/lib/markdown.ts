export function escapeMarkdownLinkLabel(label: string) {
  return label.replace(/[\\[\]]/g, '\\$&');
}

export function readableMarkdown(markdown: string, releaseLabel: string, releasesUrl: string) {
  const stack: string[] = [];
  let fence: string | undefined;
  return markdown.split('\n').map((original) => {
    const line = original.replace(new RegExp(`^ {0,${stack.length * 2}}`), '');
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (fence[0] === delimiter[0] && delimiter.length >= fence.length) fence = undefined;
      return line;
    }
    if (fence) return line;
    const close = /^<\/(Tabs|Tab|Accordions|Accordion|Callout)>\s*$/.exec(line);
    if (close && stack.at(-1) === close[1]) { stack.pop(); return ''; }
    const open = /^<(Tabs|Tab|Accordions|Accordion|Callout)\b([^>]*)>\s*$/.exec(line);
    if (open) {
      stack.push(open[1]);
      const title = /\b(?:title|value)="([^"]*)"/.exec(open[2])?.[1];
      return title ? `**${title}**\n` : '';
    }
    const screenshot = /^<ProductScreenshot\b([^>]*)\/>\s*$/.exec(line);
    if (screenshot) {
      const alt = /\balt="([^"]*)"/.exec(screenshot[1])?.[1];
      const caption = /\bcaption="([^"]*)"/.exec(screenshot[1])?.[1];
      if (alt) return [alt, caption].filter(Boolean).join('\n\n');
    }
    if (/^<ReleaseChangelog\s*\/>\s*$/.test(line)) return `[${escapeMarkdownLinkLabel(releaseLabel)}](${releasesUrl})`;
    const callout = /^<Callout\b[^>]*>(.*)<\/Callout>\s*$/.exec(line);
    if (callout) return callout[1];
    return line;
  }).join('\n');
}
