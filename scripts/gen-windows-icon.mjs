import { readFileSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const master = readFileSync(new URL("../src/assets/komabot-mascot.svg", import.meta.url), "utf8");
const artwork = /<svg[^>]*viewBox="0 0 256 256"[^>]*>([\s\S]+)<\/svg>/.exec(master)?.[1];
if (!artwork) throw new Error("Expected a 256×256 KomaBot mascot SVG");

const smallArtwork = artwork
  .replaceAll('y="65" width="18" height="29" rx="9"', 'y="60" width="24" height="37" rx="12"')
  .replace('x="95"', 'x="92"')
  .replace('x="143"', 'x="140"')
  .replace('M114 108Q128 122 142 108', 'M110 110Q128 126 146 110')
  .replace('stroke-width="12"', 'stroke-width="20"');
if (smallArtwork === artwork) throw new Error("The small-icon face needs updating for this mascot SVG");

function render(size, opticalFace = size <= 48) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="52" fill="#16141C"/>
  ${opticalFace ? smallArtwork : artwork}
</svg>`;
  return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
}

const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const frames = sizes.map((size, index) => {
  const pixels = render(size);
  const entry = 6 + 16 * index;
  header[entry] = header[entry + 1] = size % 256;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(pixels.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += pixels.length;
  return pixels;
});

writeFileSync(new URL("../build/icon.ico", import.meta.url), Buffer.concat([header, ...frames]));
writeFileSync(new URL("../electron/resources/app-icon-win.png", import.meta.url), render(32));
writeFileSync(new URL("../electron/resources/app-icon-win@2x.png", import.meta.url), render(64, true));
