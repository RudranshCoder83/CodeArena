import { useContext } from "react";
import { DuelContext } from "./DuelContextStore";

export function useDuel() {
  const context = useContext(DuelContext);
  if (!context) throw new Error("useDuel must be used inside DuelProvider");
  return context;
}
