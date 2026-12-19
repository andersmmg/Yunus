import { describe, expect, it } from "vitest";

import { mergeLockedPick, originsFor } from "./locks";

describe("mergeLockedPick", () => {
  const current = {
    given: "Mary",
    surname: "Smith",
    full: "Mary Smith",
    country: "US",
    givenCountry: "US",
    surnameCountry: "GB",
  };
  const candidate = {
    given: "James",
    surname: "Jones",
    full: "James Jones",
    country: "CA",
    givenCountry: "CA",
    surnameCountry: "CA",
  };
  const origins = originsFor(current);

  it("uses the candidate when both parts are unlocked", () => {
    expect(mergeLockedPick(current, origins, candidate, { given: false, surname: false })).toEqual({
      pick: candidate,
      origins: { given: "CA", surname: "CA" },
    });
  });

  it("keeps both parts and origins when both are locked", () => {
    expect(mergeLockedPick(current, origins, candidate, { given: true, surname: true })).toEqual({
      pick: current,
      origins,
    });
  });

  it("keeps the locked part and takes the unlocked part from the candidate", () => {
    expect(mergeLockedPick(current, origins, candidate, { given: true, surname: false })).toEqual({
      pick: {
        given: "Mary",
        surname: "Jones",
        full: "Mary Jones",
        country: "CA",
        givenCountry: "US",
        surnameCountry: "CA",
      },
      origins: { given: "US", surname: "CA" },
    });
    expect(mergeLockedPick(current, origins, candidate, { given: false, surname: true })).toEqual({
      pick: {
        given: "James",
        surname: "Smith",
        full: "James Smith",
        country: "CA",
        givenCountry: "CA",
        surnameCountry: "GB",
      },
      origins: { given: "CA", surname: "GB" },
    });
  });
});
