// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { SELECT_CONTRAST_SCRIPT } from "./select-contrast";

const LIGHT = "color: rgb(251, 247, 240)";
const DARK = "color: rgb(17, 17, 17)";
const CLEAR = "background-color: rgba(0, 0, 0, 0)";

describe("readable lists", () => {
  beforeAll(() => {
    // As in a page: the script as a script element.
    const script = document.createElement("script");
    script.textContent = SELECT_CONTRAST_SCRIPT;
    document.head.append(script);
  });

  const press = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  const open = (html: string) => {
    document.body.innerHTML = html;
    press(document.querySelector("select")!);
    return Array.from(document.querySelectorAll<HTMLElement>("option"));
  };
  const list = (field: string, options: string[], attributes = "") =>
    `<div style="background-color: rgb(20, 16, 48)"><select ${attributes} style="${field}">${options
      .map((style) => `<option style="${style}">Land</option>`)
      .join("")}</select></div>`;

  it("gives light text on Chromium's white the colour of the closed field", () => {
    const field = "background-color: rgba(185, 174, 251, 0.07)";
    const [first, second] = open(list(field, [`${LIGHT}; ${CLEAR}`, `${LIGHT}; ${CLEAR}`]));
    expect(first.style.backgroundColor).toBe("rgb(32, 27, 62)");
    expect(first.style.getPropertyPriority("background-color")).toBe("important");
    expect(second.style.backgroundColor).toBe("rgb(32, 27, 62)");
  });

  it("reads color(srgb …), as color-mix() computes to", () => {
    const [option] = open(list(CLEAR, [`color: color(srgb 0.98 0.97 0.94); ${CLEAR}`]));
    expect(option.style.backgroundColor).toBe("rgb(20, 16, 48)");
  });

  it("leaves lists alone that can be read", () => {
    const own = "background-color: rgb(255, 255, 255)";
    expect(open(list(CLEAR, [`${DARK}; ${own}`]))[0].style.backgroundColor).toBe(
      "rgb(255, 255, 255)",
    );
    expect(open(list(CLEAR, [`${DARK}; ${CLEAR}`]))[0].style.backgroundColor).toBe(
      "rgba(0, 0, 0, 0)",
    );
    const solid = "background-color: rgb(35, 30, 70)";
    expect(open(list(solid, [`${LIGHT}; ${CLEAR}`]))[0].style.backgroundColor).toBe(
      "rgba(0, 0, 0, 0)",
    );
  });

  it("leaves lists alone that are part of the page", () => {
    const [option] = open(list(CLEAR, [`${LIGHT}; ${CLEAR}`], "multiple"));
    expect(option.style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("gives the page's own colours back when the page turned light", () => {
    const [option] = open(list(CLEAR, [`${LIGHT}; ${CLEAR}`]));
    expect(option.style.backgroundColor).toBe("rgb(20, 16, 48)");
    option.style.color = "rgb(17, 17, 17)";
    press(document.querySelector("select")!);
    expect(option.style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(option.style.getPropertyPriority("background-color")).toBe("");
  });
});
