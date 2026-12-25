"use client";

import { useCallback, useEffect, useState } from "react";

/** One answer from the server. Undefined while it loads, null when it failed or cannot be read: neither is ever shown as 0. */
export function useAnswer<T>(url: string, readable: (body: any) => boolean): { data: T | null | undefined; again: () => void } {
  const [data, setData] = useState<T | null | undefined>(undefined);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let wanted = true;
    fetch(url, { cache: "no-store" }).then(async (res) => (res.ok ? res.json() : null)).then((body) => { if (wanted) setData(body && !body.error && readable(body) ? body : null); }).catch(() => { if (wanted) setData(null); });
    return () => { wanted = false; };
    // `readable` is a fixed check of the answer's shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, turn]);
  return { data, again: useCallback(() => { setData(undefined); setTurn((n) => n + 1); }, []) };
}
