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
    const parts = [...document.querySelectorAll("main > section, main > nav, main > button, main > footer")];
    const name = (el) => el.id || el.tagName.toLowerCase();
    const problems = [];
    parts.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      if (el.scrollHeight > el.clientHeight + 1) problems.push(`${name(el)} spills out of its box`);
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
    test(`fits on one screen at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height);
      expect(await pageScrolls(page)).toEqual({ down: false, sideways: false });
      expect(await layoutProblems(page)).toEqual([]);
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
    await page.getByRole("link", { name: "[e] experience" }).click();
    await expectOnlyHighlighted(page, "experience");
    await page.getByRole("link", { name: "[h] home" }).click();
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
    test(`scrolls down, with every nav link uncovered, at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height);
      expect(await pageScrolls(page)).toEqual({ down: true, sideways: false });
      const covered = await page.evaluate(() => {
        const button = document.getElementById("open-game").getBoundingClientRect();
        return [...document.querySelectorAll("nav a")]
          .filter((link) => {
            const r = link.getBoundingClientRect();
            return r.left < button.right && button.left < r.right && r.top < button.bottom && button.top < r.bottom;
          })
          .map((link) => link.textContent);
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
