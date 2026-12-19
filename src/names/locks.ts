import type { NamePick } from "./generator";

export interface PartOrigins {
  given?: string;
  surname?: string;
}

export interface NameLocks {
  given: boolean;
  surname: boolean;
}

export function originsFor(pick: NamePick): PartOrigins {
  return {
    given: pick.given ? (pick.givenCountry ?? pick.country) : undefined,
    surname: pick.surname ? (pick.surnameCountry ?? pick.country) : undefined,
  };
}

export function mergeLockedPick(
  currentPick: NamePick,
  currentOrigins: PartOrigins,
  candidate: NamePick,
  locks: NameLocks,
): { pick: NamePick; origins: PartOrigins } {
  if (locks.given && locks.surname) return { pick: currentPick, origins: currentOrigins };
  if (!locks.given && !locks.surname) return { pick: candidate, origins: originsFor(candidate) };
  const candidateOrigins = originsFor(candidate);
  const given = locks.given ? currentPick.given : candidate.given;
  const surname = locks.surname ? currentPick.surname : candidate.surname;
  const mergedOrigins: PartOrigins = {
    given: locks.given ? currentOrigins.given : candidateOrigins.given,
    surname: locks.surname ? currentOrigins.surname : candidateOrigins.surname,
  };
  const givenCountry = locks.given ? currentPick.givenCountry : candidate.givenCountry;
  const surnameCountry = locks.surname ? currentPick.surnameCountry : candidate.surnameCountry;
  const country =
    locks.given && !locks.surname
      ? (mergedOrigins.surname ?? candidate.country)
      : candidate.country;
  return {
    pick: {
      ...(given ? { given } : {}),
      ...(surname ? { surname } : {}),
      full: [given, surname].filter(Boolean).join(" "),
      country,
      ...(givenCountry ? { givenCountry } : {}),
      ...(surnameCountry ? { surnameCountry } : {}),
    },
    origins: mergedOrigins,
  };
}
