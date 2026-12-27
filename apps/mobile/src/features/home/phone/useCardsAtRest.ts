import { useEffect, useState } from "react";

const SETTLE_MS = 300;

/**
 * Whether cards take presses. A tap that follows another too closely was meant for what stood there
 * before, so they take none right after one came, went or changed places.
 */
export function useCardsAtRest(arrangement: string): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the clock, from when the cards are drawn
  useEffect(() => {
    const timer = setTimeout(() => setSettled(arrangement), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [arrangement]);
  return settled === arrangement;
}
