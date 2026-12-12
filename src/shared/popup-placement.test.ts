import { describe, expect, it } from "vitest";
import { placePopup } from "./popup-placement";

const screen = { x: 0, y: 0, width: 1440, height: 900 };
const size = { width: 360, height: 500 };

describe("extension pop-up placement", () => {
  it("opens under a toolbar button, right edges lined up", () => {
    expect(placePopup({ x: 1300, y: 40, width: 28, height: 28 }, size, screen)).toEqual({
      x: 1328 - 360,
      y: 73,
    });
  });

  it("stays on screen for a button at the left edge", () => {
    expect(placePopup({ x: 8, y: 40, width: 28, height: 28 }, size, screen).x).toBe(0);
  });

  it("opens above a button low in a side bar", () => {
    expect(placePopup({ x: 8, y: 840, width: 28, height: 28 }, size, screen)).toEqual({
      x: 0,
      y: 840 - 5 - 500,
    });
  });

  it("opens beside the button when neither above nor below fits", () => {
    const tall = { width: 360, height: 600 };
    const short = { x: 0, y: 0, width: 1440, height: 800 };
    // A button in a left side bar: to its right, kept within the screen.
    expect(placePopup({ x: 8, y: 400, width: 28, height: 28 }, tall, short)).toEqual({
      x: 41,
      y: 200,
    });
    // In a right side bar: to its left.
    expect(placePopup({ x: 1404, y: 400, width: 28, height: 28 }, tall, short)).toEqual({
      x: 1404 - 5 - 360,
      y: 200,
    });
  });

  it("respects a taskbar at the side of the screen", () => {
    const work = { x: 60, y: 0, width: 1380, height: 900 };
    expect(placePopup({ x: 70, y: 40, width: 28, height: 28 }, size, work).x).toBe(60);
  });
});
