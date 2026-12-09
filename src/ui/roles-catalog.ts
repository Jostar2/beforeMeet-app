"use client";
import { useMemo, useSyncExternalStore } from "react";
import {
  DEFAULT_ROLE_SUGGESTIONS,
  getCustomRoles,
  mergeRoleSuggestions,
  subscribeCustomRoles,
} from "./roles-data";

export * from "./roles-data";

const SERVER_EMPTY: readonly string[] = [];

export function useCustomRoles(): readonly string[] {
  return useSyncExternalStore(subscribeCustomRoles, getCustomRoles, () => SERVER_EMPTY);
}

export function useAllRoleSuggestions(base: readonly string[] = DEFAULT_ROLE_SUGGESTIONS): readonly string[] {
  const custom = useCustomRoles();
  return useMemo(() => mergeRoleSuggestions(custom, base), [custom, base]);
}
