import { setMessageOverlay } from "@sarbast/i18n";
import { type ModuleRegistry, ModuleRegistryContext, type UiModule } from "@sarbast/sdk";
import { type ReactNode, useEffect, useMemo } from "react";
import { usePrefs } from "./prefs";

/**
 * Provides the module list and the company's edition profile. An optional module that defines
 * profiles (gold) is on exactly when the active profile is one of its own; other optional modules
 * follow the per-device switch list.
 */
export function ModuleRegistryProvider({ modules, children }: { modules: readonly UiModule[]; children: ReactNode }) {
  const disabled = usePrefs((s) => s.disabledModules);
  const setModuleEnabled = usePrefs((s) => s.setModuleEnabled);
  const profileId = usePrefs((s) => s.editionProfile);
  const setProfile = usePrefs((s) => s.setEditionProfile);
  const value = useMemo<ModuleRegistry>(() => {
    const profiles = modules.flatMap((m) => m.profiles ?? []);
    const profile = profiles.find((p) => p.id === profileId);
    const isEnabled = (id: string) => {
      const mod = modules.find((m) => m.id === id);
      if (!mod) return false;
      if (!mod.optional) return true;
      if (profile && mod.profiles?.length) return mod.profiles.some((p) => p.id === profile.id);
      return !disabled.includes(id);
    };
    return {
      all: modules,
      enabled: modules.filter((m) => isEnabled(m.id)),
      isEnabled,
      setEnabled: setModuleEnabled,
      profiles,
      profile,
      setProfile,
    };
  }, [modules, disabled, setModuleEnabled, profileId, setProfile]);
  const overrides = value.profile?.messageOverrides;
  useEffect(() => {
    setMessageOverlay(overrides ?? null);
    return () => setMessageOverlay(null);
  }, [overrides]);
  return <ModuleRegistryContext.Provider value={value}>{children}</ModuleRegistryContext.Provider>;
}
