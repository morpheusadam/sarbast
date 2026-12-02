import { type ModuleRegistry, ModuleRegistryContext, type UiModule } from "@sarbast/sdk";
import { type ReactNode, useMemo } from "react";
import { usePrefs } from "./prefs";

/** Provides the module list; optional modules can be switched off (edition 1 = gold off). */
export function ModuleRegistryProvider({ modules, children }: { modules: readonly UiModule[]; children: ReactNode }) {
  const disabled = usePrefs((s) => s.disabledModules);
  const setModuleEnabled = usePrefs((s) => s.setModuleEnabled);
  const value = useMemo<ModuleRegistry>(() => {
    const isEnabled = (id: string) => {
      const mod = modules.find((m) => m.id === id);
      return !!mod && (!mod.optional || !disabled.includes(id));
    };
    return {
      all: modules,
      enabled: modules.filter((m) => isEnabled(m.id)),
      isEnabled,
      setEnabled: setModuleEnabled,
    };
  }, [modules, disabled, setModuleEnabled]);
  return <ModuleRegistryContext.Provider value={value}>{children}</ModuleRegistryContext.Provider>;
}
