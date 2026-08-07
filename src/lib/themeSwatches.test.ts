import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseThemeSwatches, swatchFor } from "./themeSwatches";
import { LEGACY_IDS, THEMES } from "./themes";

const stylesDir = path.join(import.meta.dirname, "../styles");

describe("parseThemeSwatches", () => {
  it("resolves every picker theme to a real swatch from the shipped CSS", async () => {
    const [themesCss, tokensCss] = await Promise.all([
      readFile(path.join(stylesDir, "themes.css"), "utf8"),
      readFile(path.join(stylesDir, "tokens.css"), "utf8"),
    ]);
    const swatches = parseThemeSwatches(themesCss, tokensCss);
    for (const theme of THEMES) {
      const swatch = swatchFor(swatches, theme.id);
      expect(swatch, `missing swatch for ${theme.id}`).toBeDefined();
      expect(swatch!.bg).toMatch(/\S/);
      expect(swatch!.text).toMatch(/\S/);
      expect(swatch!.accent).toMatch(/\S/);
    }
  });

  it("resolves legacy theme ids to their successor's swatch", async () => {
    const [themesCss, tokensCss] = await Promise.all([
      readFile(path.join(stylesDir, "themes.css"), "utf8"),
      readFile(path.join(stylesDir, "tokens.css"), "utf8"),
    ]);
    const swatches = parseThemeSwatches(themesCss, tokensCss);
    for (const [legacyId, currentId] of Object.entries(LEGACY_IDS)) {
      expect(swatchFor(swatches, legacyId)).toEqual(swatchFor(swatches, currentId));
    }
  });
});
