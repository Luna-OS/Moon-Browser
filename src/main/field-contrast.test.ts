// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { FIELD_CONTRAST_SCRIPT } from "./field-contrast";

describe("readable typing", () => {
  beforeAll(() => {
    // As in a page: the script as a script element.
    const script = document.createElement("script");
    script.textContent = FIELD_CONTRAST_SCRIPT;
    document.head.append(script);
  });

  const field = (html: string) => {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>("input, textarea, [contenteditable]")!;
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    return el;
  };

  it("makes black on black readable", () => {
    const el = field('<input style="color: rgb(0, 0, 0); background-color: rgb(0, 0, 0)">');
    expect(el.style.getPropertyValue("color")).toBe("rgb(242, 242, 242)");
    expect(el.style.getPropertyPriority("color")).toBe("important");
  });

  it("makes white on white readable, the background taken from behind the field", () => {
    const el = field(
      '<div style="background-color: rgb(255, 255, 255)"><textarea style="color: rgb(250, 250, 250); background-color: rgba(0, 0, 0, 0)"></textarea></div>',
    );
    expect(el.style.getPropertyValue("color")).toBe("rgb(17, 17, 17)");
  });

  it("leaves readable fields and other inputs alone", () => {
    expect(
      field('<input style="color: rgb(20, 20, 20); background-color: rgb(255, 255, 255)">').style
        .color,
    ).toBe("rgb(20, 20, 20)");
    expect(
      field('<input type="checkbox" style="color: rgb(0, 0, 0); background-color: rgb(0, 0, 0)">')
        .style.color,
    ).toBe("rgb(0, 0, 0)");
  });
});

describe("the Android copy", () => {
  it("is the same script as on the desktop", async () => {
    const { readFileSync } = await import("node:fs");
    const kotlin = readFileSync(
      `${process.cwd()}/android/app/src/main/java/io/lunaos/luma/core/FieldContrast.kt`,
      "utf8",
    );
    const copy = /const val SCRIPT = """([\s\S]*?)"""/.exec(kotlin)?.[1];
    expect(copy).toBe(FIELD_CONTRAST_SCRIPT);
  });
});
