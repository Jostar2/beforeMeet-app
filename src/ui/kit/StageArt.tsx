"use client";
import { createContext, useContext, type ReactNode } from "react";

export interface StageArtSpec {
  readonly src: string;
  readonly label?: string;
}

const StageArtContext = createContext<StageArtSpec | null>(null);

export function StageArtProvider({ art, children }: { art: StageArtSpec | null; children: ReactNode }) {
  return <StageArtContext.Provider value={art}>{children}</StageArtContext.Provider>;
}

export function useStageArt(): StageArtSpec | null {
  return useContext(StageArtContext);
}
