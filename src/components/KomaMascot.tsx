import { useMemo } from "react";
import celebrate from "@/assets/koma-mascot/celebrate.svg?raw";
import curious from "@/assets/koma-mascot/curious.svg?raw";
import drowsy from "@/assets/koma-mascot/drowsy.svg?raw";
import happy from "@/assets/koma-mascot/happy.svg?raw";
import idle from "@/assets/koma-mascot/idle.svg?raw";
import listening from "@/assets/koma-mascot/listening.svg?raw";
import proud from "@/assets/koma-mascot/proud.svg?raw";
import suspicious from "@/assets/koma-mascot/suspicious.svg?raw";
import working from "@/assets/koma-mascot/working.svg?raw";
import { KOMA_MASCOT_COLORS, useKomaMascotColor } from "@/lib/koma-mascot-color";

const artwork = { celebrate, curious, drowsy, happy, idle, listening, proud, suspicious, working };

export type KomaMascotState = keyof typeof artwork;

export function KomaMascot({ state, size, label = "" }: {
  state: KomaMascotState;
  size: number;
  label?: string;
}) {
  const color = useKomaMascotColor();
  const src = useMemo(() => {
    const body = artwork[state].replace(
      `fill="${KOMA_MASCOT_COLORS.purple}"`,
      `fill="${KOMA_MASCOT_COLORS[color]}"`,
    );
    return `data:image/svg+xml,${encodeURIComponent(body)}`;
  }, [state, color]);

  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={label}
      className="block shrink-0"
      draggable={false}
    />
  );
}
