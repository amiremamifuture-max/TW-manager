import { describe, expect, it } from "vitest";
import { en, fa, formatNumber, isRtl, t } from "./i18n";

describe("i18n", () => {
  it("has every English key translated in Persian", () => {
    const missing = Object.keys(en).filter((key) => !(key in fa));
    expect(missing).toEqual([]);
  });

  it("never returns a raw key for known labels", () => {
    expect(t("fa", "weight")).toBe("وزن");
    expect(t("fa", "daily")).toBe("روزانه");
    expect(t("en", "typeSwot")).toBe("SWOT");
  });

  it("falls back to English then the key", () => {
    expect(t("fa", "definitely_missing")).toBe("definitely_missing");
  });

  it("renders Persian digits only for Persian with the option enabled", () => {
    expect(formatNumber(1234567, "fa", true)).toBe("۱۲۳۴۵۶۷");
    expect(formatNumber(1234567, "fa", false)).toBe("1234567");
    expect(formatNumber(1234567, "en", true)).toBe("1234567");
  });

  it("detects RTL", () => {
    expect(isRtl("fa")).toBe(true);
    expect(isRtl("en")).toBe(false);
  });
});
