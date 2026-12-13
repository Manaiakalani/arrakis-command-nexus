import Image from 'next/image';

// Keep a smaller base layer on phones. Zoom uses the original 2048px map.
export function BasinTerrain({ scale }: { scale: number }) {
  return <Image src="/maps/hagga-basin-hd.webp" alt="" fill draggable={false}
    className="pointer-events-none select-none" unoptimized={scale > 1}
    sizes="(max-width: 1023px) 100vw, (max-width: 1279px) 76vw, 60vw" />;
}
