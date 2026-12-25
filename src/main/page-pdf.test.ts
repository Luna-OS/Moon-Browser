import { describe, expect, it, vi } from "vitest";

vi.mock("./downloads", () => ({ uniquePath: (dir: string, name: string) => `${dir}/${name}` }));
const { pdfName } = await import("./page-pdf");

describe("a PDF's name", () => {
  it("is the page's title, as every system takes it", () => {
    expect(pdfName("The moon: a guide / part 2", "x")).toBe("The moon a guide part 2.pdf");
    expect(pdfName("  ...hidden. ", "x")).toBe("hidden.pdf");
    expect(pdfName("\u202Efdp.exe", "x")).toBe("fdp.exe.pdf");
    expect(pdfName("", "moon.example")).toBe("moon.example.pdf");
    expect(pdfName("???", "")).toBe("Luma.pdf");
    expect(pdfName("con", "")).toBe("_con.pdf");
    expect(pdfName("x".repeat(500), "").length).toBe(124);
    // Three or four bytes a character, where a name may have 255.
    const long = pdfName("月".repeat(100), "");
    expect(long).toBe(`${"月".repeat(66)}.pdf`);
    expect(pdfName("🌙".repeat(100), "")).toBe(`${"🌙".repeat(50)}.pdf`);
  });
});
