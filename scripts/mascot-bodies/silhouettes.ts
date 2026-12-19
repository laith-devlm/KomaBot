import type { BodyDef } from "./builders.ts"
import { box, circle, ellipse, grow, polygon, toPath, union, type Field } from "./draw.ts"
import { flatten } from "./geometry.ts"

function rotated(field: Field, angle: number, cx = 24, cy = 24): Field {
  const radians = angle * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return (x, y) => field(cx + (x - cx) * cos + (y - cy) * sin, cy - (x - cx) * sin + (y - cy) * cos)
}

const antenna = (x: number, y: number, length: number) =>
  union(box(x - 1.3, y, x + 1.3, y + length, 1.3), circle(x, y, 3))

const viewBox: BodyDef["viewBox"] = [0, 0, 48, 48]

function body(id: string, name: string, outline: Field | string): BodyDef {
  if (typeof outline === "string") return { id, name, d: outline, viewBox }
  return { id, name, d: toPath((x, y) => outline(x / 5, y / 5), 0.18), viewBox: [0, 0, 240, 240] }
}

const gearQuarter: [number, number][] = [
  [24, 2.9], [25.36, 3.29], [26.58, 4.37], [27.61, 5.86],
  [28.45, 7.39], [29.22, 8.61], [30.08, 9.31], [31.19, 9.43],
  [32.60, 9.10], [34.28, 8.62], [36.05, 8.29], [37.68, 8.40],
  [38.92, 9.08], [39.60, 10.32], [39.71, 11.95], [39.38, 13.72],
  [38.90, 15.40], [38.57, 16.81], [38.69, 17.92], [39.39, 18.78],
  [40.61, 19.55], [42.14, 20.39], [43.63, 21.42], [44.71, 22.64],
]

const gear = polygon([
  ...gearQuarter,
  ...gearQuarter.map(([x, y]): [number, number] => [48 - y, x]),
  ...gearQuarter.map(([x, y]): [number, number] => [48 - x, 48 - y]),
  ...gearQuarter.map(([x, y]): [number, number] => [y, 48 - x]),
])

const heartLobes = flatten([
  "M7 25",
  "C3.68629 20.30558 4.80558 13.81371 9.5 10.5",
  "C14.19442 7.18629 20.68629 8.30558 24 13",
  "C27.31371 8.30558 33.80558 7.18629 38.5 10.5",
  "C43.19442 13.81371 44.31371 20.30558 41 25",
].join(" "), 0.004).flat()

export const SILHOUETTE_BODIES = [
  body("waddle", "Waddle", union(antenna(24, 6, 5), ellipse(16.5, 41, 5.5, 3), ellipse(31.5, 41, 5.5, 3), circle(24, 24, 16.5))),
  body("droplet", "Droplet", "M24 6C33 6 39 18 41 28C43 38 35 43 24 43C13 43 5 38 7 28C9 18 15 6 24 6Z"),
  body("cloud", "Cloud", union(antenna(26, 6, 8), circle(15, 27, 10), circle(26, 22, 12), circle(35, 29, 9), box(5, 27, 43, 42, 7.5))),
  body("bean", "Bean", union(antenna(20, 4, 7), rotated(ellipse(24, 26, 20, 14), -12, 24, 26))),
  body("onigiri", "Onigiri", grow(polygon([[24, 9], [41, 38], [7, 38]]), 6)),
  {
    ...body("peanut", "Peanut", union(antenna(24, 7, 6), circle(15, 26, 12), circle(33, 26, 12), box(15, 17, 33, 35))),
    faceScale: 0.76,
  },
  body("pebble", "Pebble", "M9 16C13 8 30 4 38 11C46 18 45 33 35 40C25 47 9 45 6 33C5 27 7 20 9 16Z"),
  body("tiltedSquare", "Tilted square", rotated(union(antenna(24, 5, 6), box(8, 9, 40, 41, 12)), 12)),
  body("jelly", "Jelly", rotated(ellipse(24, 25, 13.5, 19), 18)),
  body("gem", "Gem", grow(polygon([[24, 7], [40.5, 18.5], [34.5, 40], [13.5, 40], [7.5, 18.5]]), 4.5)),
  body("gear", "Gear", gear),
  body("heart", "Heart", grow(polygon([...heartLobes, [24, 42]]), 3)),
]
