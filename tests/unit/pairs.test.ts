import { describe, expect, it } from "vitest";
import { sameTeam } from "@/lib/pairs";

describe("sameTeam (who can be paired)", () => {
  it("needs a shared subgroup", () => {
    expect(sameTeam(["S1", "S2"], ["S2"])).toBe(true);
    expect(sameTeam(["S1"], ["S2"])).toBe(false);
    expect(sameTeam(["S1"], [])).toBe(false);
  });

  it("lets players in no subgroup be paired with each other", () => {
    expect(sameTeam([], [])).toBe(true);
  });
});
