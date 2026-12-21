import { useEffect, useState } from "react";

import { loadBookFormat, rememberBookFormat, type BookFormat } from "./bookFormat";
import { useDataVersion } from "../state/events";

export function useBookFormat(bookId: string | null | undefined): BookFormat | null {
  const [format, setFormat] = useState<BookFormat | null>(null);
  const version = useDataVersion("meta", "all");

  useEffect(() => {
    let live = true;
    if (!bookId) {
      setFormat("prose");
      return;
    }
    void loadBookFormat(bookId).then(
      (loaded) => {
        rememberBookFormat(bookId, loaded);
        if (live) setFormat(loaded);
      },
      () => {
        if (live) setFormat("prose");
      },
    );
    return () => {
      live = false;
    };
  }, [bookId, version]);

  return format;
}
