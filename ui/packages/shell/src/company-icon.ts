import { capQuery, useCoreClient } from "@sarbast/client-core";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

const SIDE = 64;

/** The browser tab wears the company's own logo (Sales & Inventory edition), else the app's icon. */
export function useCompanyIcon(shop: boolean): void {
  const art = useQuery({ ...capQuery(useCoreClient(), "core.art.get", {}), enabled: shop });
  const logo = shop ? (art.data?.logo ?? "") : "";
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!logo || !link) return;
    const before = { href: link.href, type: link.type };
    const image = new Image();
    image.onload = () => {
      // drawn onto a square, so a wide or tall logo keeps its shape in every browser
      const canvas = document.createElement("canvas");
      canvas.width = SIDE;
      canvas.height = SIDE;
      const scale = Math.min(SIDE / image.width, SIDE / image.height);
      const [w, h] = [image.width * scale, image.height * scale];
      canvas.getContext("2d")?.drawImage(image, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
      link.type = "image/png";
      link.href = canvas.toDataURL("image/png");
    };
    image.src = logo;
    return () => {
      image.onload = null;
      link.href = before.href;
      link.type = before.type;
    };
  }, [logo]);
}
