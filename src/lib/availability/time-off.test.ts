import { describe, expect, it } from "vitest";
import { timeOffAffectingLocation } from "./time-off";

describe("店舗に影響する休暇・休憩の条件", () => {
  it("その店舗の登録と、他店舗で登録した休憩以外の休暇を対象にする", () => {
    expect(timeOffAffectingLocation("loc_a")).toEqual({ OR: [{ locationId: "loc_a" }, { type: { not: "BREAK" } }] });
  });
});
