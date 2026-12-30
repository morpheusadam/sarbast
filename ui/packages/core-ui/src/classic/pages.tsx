import type { ComponentType } from "react";
import { useClassic } from "../shop";

/** The simple page in Sales & Inventory, the full screen everywhere else. */
export const classic = (Simple: ComponentType, Full: ComponentType): ComponentType =>
  function ClassicOrFull() {
    return useClassic() ? <Simple /> : <Full />;
  };
