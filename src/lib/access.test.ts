import { describe, expect, it } from "vitest";
import { decideAccess } from "./access";
import { roleHome } from "@/i18n/routing";
import type { Role } from "./users";

const ROLES: Role[] = ["patient", "doctor", "secretary", "admin"];

describe("decideAccess (role guard decisions)", () => {
  it("sends anonymous visitors to login for every panel", () => {
    for (const role of ROLES) {
      expect(decideAccess(undefined, role)).toEqual({ action: "login" });
    }
  });

  it("allows the matching role", () => {
    for (const role of ROLES) {
      expect(decideAccess({ role }, role)).toEqual({ action: "allow" });
    }
  });

  it("sends a wrong-role user to their own panel, never the requested one", () => {
    expect(decideAccess({ role: "patient" }, "admin")).toEqual({ action: "own-panel", role: "patient" });
    expect(decideAccess({ role: "secretary" }, "doctor")).toEqual({ action: "own-panel", role: "secretary" });
    expect(decideAccess({ role: "admin" }, "patient")).toEqual({ action: "own-panel", role: "admin" });
  });

  it("every role has a distinct panel home", () => {
    const homes = ROLES.map((r) => roleHome[r]);
    expect(new Set(homes).size).toBe(4);
    expect(roleHome.secretary).toBe("/panel/clinic");
  });
});
