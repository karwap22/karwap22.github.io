const { test, expect } = require("@playwright/test");

const sections = ["home", "experience", "projects", "education", "skills", "achievements"];

test.beforeEach(async ({ page }) => {
  // Keep test runs out of the real Google Analytics numbers.
  await page.route(/googletagmanager\.com|google-analytics\.com/, (route) => route.abort());
});

async function openAt(page, width, height, path = "/") {
  await page.setViewportSize({ width, height });
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
}

// Names of the page parts that overlap, spill out of their box, or leave the window.
function layoutProblems(page) {
  return page.evaluate(() => {
    const parts = [...document.querySelectorAll("main > section, main > nav, main > .actions")];
    const name = (el) => el.id || el.className || el.tagName.toLowerCase();
    const problems = [];
    parts.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      if (el.scrollHeight > el.clientHeight + 1) problems.push(`${name(el)} spills out of its box`);
      if (el.scrollWidth > el.clientWidth + 1) problems.push(`${name(el)} spills out sideways`);
      if (a.top < 0 || a.left < 0 || a.bottom > innerHeight || a.right > innerWidth) problems.push(`${name(el)} leaves the window`);
      for (const other of parts.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        const overlaps = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        if (overlaps) problems.push(`${name(el)} overlaps ${name(other)}`);
      }
    });
    return problems;
  });
}

const themeSwitch = (page) => page.getByRole("button", { name: /^(Dark|Light) mode$/ });

// "light" or "dark", judged by the background color that is really on the page.
const shownMode = (page) =>
  page.evaluate(() => {
    const [red, green, blue] = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
    return red + green + blue > 380 ? "light" : "dark";
  });

const pageScrolls = (page) =>
  page.evaluate(() => {
    const { scrollHeight, scrollWidth } = document.documentElement;
    return { down: scrollHeight > innerHeight, sideways: scrollWidth > innerWidth };
  });

// Smooth scrolling is still moving for its last few pixels, and jumping during it cancels the next scroll.
const scrollToFinish = (page) =>
  page.evaluate(async () => {
    let last;
    let stillFrames = 0;
    while (stillFrames < 10) {
      stillFrames = scrollY === last ? stillFrames + 1 : 0;
      last = scrollY;
      await new Promise(requestAnimationFrame);
    }
  });

const opacities = (page) =>
  page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, Number(getComputedStyle(document.getElementById(id)).opacity)])), sections);

async function expectOnlyHighlighted(page, id) {
  await expect(async () => {
    const values = await opacities(page);
    for (const section of sections) {
      if (section === id) expect(values[section]).toBe(1);
      else expect(values[section], `${section} is dimmed`).toBeLessThan(0.6);
    }
  }).toPass({ timeout: 3000 });
}

async function expectNothingDimmed(page) {
  await expect(async () => {
    expect(Object.values(await opacities(page))).toEqual(sections.map(() => 1));
  }).toPass({ timeout: 3000 });
}

test.describe("landscape window", () => {
  for (const [width, height] of [[1100, 600], [1280, 600], [1366, 650], [1440, 780], [1920, 950], [2560, 1300], [3440, 1300]]) {
    test(`fits on one screen in both modes at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height);
      for (let mode = 0; mode < 2; mode++) {
        expect(await pageScrolls(page)).toEqual({ down: false, sideways: false });
        expect(await layoutProblems(page)).toEqual([]);
        await themeSwitch(page).click();
      }
    });
  }

  test("job descriptions stay readable on a small laptop", async ({ page }) => {
    await openAt(page, 1100, 600);
    const size = await page.locator("#experience .detail").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(11.5);
  });

  test("clicking a nav link highlights its section, and home clears it", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expectNothingDimmed(page);
    await page.getByRole("link", { name: "e experience" }).click();
    await expectOnlyHighlighted(page, "experience");
    await page.getByRole("link", { name: "h home" }).click();
    await expectNothingDimmed(page);
  });

  test("each shortcut key highlights its section, and h clears it", async ({ page }) => {
    await openAt(page, 1440, 780);
    for (const [key, id] of Object.entries({ p: "projects", e: "experience", b: "education", s: "skills", a: "achievements" })) {
      await page.keyboard.press(key);
      await expectOnlyHighlighted(page, id);
    }
    await page.keyboard.press("h");
    await expectNothingDimmed(page);
  });
});

test.describe("small window", () => {
  for (const [width, height] of [[320, 640], [375, 812], [600, 900], [700, 900], [844, 390], [1024, 768], [1099, 700], [1280, 599]]) {
    test(`scrolls down, with nav links and buttons apart, at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height);
      expect(await pageScrolls(page)).toEqual({ down: true, sideways: false });
      const covered = await page.evaluate(() => {
        const controls = [...document.querySelectorAll("nav a, main .actions button")];
        return controls.flatMap((control, i) => {
          const a = control.getBoundingClientRect();
          return controls.slice(i + 1).filter((other) => {
            const b = other.getBoundingClientRect();
            return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          }).map((other) => `${control.textContent} / ${other.textContent}`);
        });
      });
      expect(covered).toEqual([]);
    });
  }

  test("a shortcut key scrolls to its section every time, without dimming", async ({ page }) => {
    await openAt(page, 375, 812);
    for (let press = 0; press < 2; press++) {
      await page.keyboard.press("e");
      await expect.poll(() => page.locator("#experience").evaluate((el) => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(5);
      await expectNothingDimmed(page);
      await scrollToFinish(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
  });
});

test("the role shows under the name", async ({ page }) => {
  await openAt(page, 1440, 780);
  await expect(page.locator("#home .role")).toHaveText("AI Engineer & Backend Developer");
});

test("the game opens, keeps its own keys, and closes back to the page", async ({ page }) => {
  await openAt(page, 1440, 780);
  await page.getByRole("button", { name: /Feeling bored/ }).click();
  await expect(page.locator("#game-board")).toBeVisible();
  await expect(page.locator("#game-status")).toContainText("Bombs 3/3");
  await expect(page.locator("main")).toBeHidden();
  await page.keyboard.press("b");
  await expect(page.locator("#game-status")).toContainText("Bombs 2/3");
  await page.keyboard.press("p");
  await expect(page.locator("#game-modal")).toBeHidden();
  await expect(page.locator("#open-game")).toBeFocused();
  await expectNothingDimmed(page);
});

test.describe("light and dark mode", () => {
  for (const mode of ["light", "dark"]) {
    test(`starts in ${mode} mode when the device is set to ${mode}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await openAt(page, 1440, 780);
      expect(await shownMode(page)).toBe(mode);
      await expect(themeSwitch(page)).toHaveText(mode === "light" ? "Dark mode" : "Light mode", { useInnerText: true });
    });

    for (const [width, height] of [[1440, 780], [375, 812]]) {
      test(`text has enough contrast in ${mode} mode at ${width}x${height}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: mode });
        await openAt(page, width, height);
        const tooFaint = await page.evaluate(() => {
          const rgb = (color) => color.match(/[\d.]+/g).map(Number);
          const luminance = (color) => {
            const [r, g, b] = rgb(color).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const background = (el) => {
            const color = getComputedStyle(el).backgroundColor;
            return rgb(color)[3] === 0 && el.parentElement ? background(el.parentElement) : color;
          };
          return [...document.querySelectorAll("main *")]
            .filter((el) => el.checkVisibility() && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
            .map((el) => {
              const [hi, lo] = [luminance(getComputedStyle(el).color), luminance(background(el))].sort((a, b) => b - a);
              return { text: el.textContent.trim().slice(0, 30), ratio: (hi + 0.05) / (lo + 0.05) };
            })
            .filter(({ ratio }) => ratio < 4.5);
        });
        expect(tooFaint).toEqual([]);
      });
    }
  }

  test("the switch changes the mode, and the choice beats the device setting after a reload", async ({ page }) => {
    await openAt(page, 1440, 780);
    await themeSwitch(page).click();
    expect(await shownMode(page)).toBe("dark");
    await page.reload();
    expect(await shownMode(page)).toBe("dark");
    await themeSwitch(page).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    expect(await shownMode(page)).toBe("light");
  });

  test("the mode is set before the main script loads, so the wrong colors never flash", async ({ page }) => {
    await page.route(/\/script\.js/, (route) => route.abort());
    await page.emulateMedia({ colorScheme: "dark" });
    await openAt(page, 1440, 780);
    await expect(themeSwitch(page)).toHaveText("Light mode", { useInnerText: true });
    expect(await shownMode(page)).toBe("dark");
  });

  test("the switch works on a phone", async ({ page }) => {
    await openAt(page, 375, 812);
    await themeSwitch(page).click();
    expect(await shownMode(page)).toBe("dark");
  });

  test("the game stays dark in light mode", async ({ page }) => {
    await openAt(page, 1440, 780);
    expect(await shownMode(page)).toBe("light");
    await page.getByRole("button", { name: /Feeling bored/ }).click();
    await expect(page.locator(".game-window")).toHaveCSS("background-color", "rgb(17, 17, 17)");
  });
});
