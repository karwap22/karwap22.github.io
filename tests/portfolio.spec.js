const { test, expect } = require("@playwright/test");

const pages = ["/", "/projects/", "/blog/"];
const sections = ["home", "experience", "skills", "achievements", "education", "contact"];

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
    const parts = [...document.querySelectorAll(".topbar, main > *")];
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

// Visible text whose contrast with its background is below 4.5.
const faintText = (page, selector) =>
  page.evaluate((selector) => {
    const rgb = (color) => color.match(/[\d.]+/g).map(Number);
    const luminance = (color) => {
      const [r, g, b] = rgb(color).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = (el) => {
      const color = getComputedStyle(el).backgroundColor;
      return rgb(color)[3] === 0 && el.parentElement ? background(el.parentElement) : color;
    };
    return [...document.querySelectorAll(selector)]
      .filter((el) => el.checkVisibility() && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()))
      .map((el) => {
        const [hi, lo] = [luminance(getComputedStyle(el).color), luminance(background(el))].sort((a, b) => b - a);
        return { text: el.textContent.trim().slice(0, 30), ratio: (hi + 0.05) / (lo + 0.05) };
      })
      .filter(({ ratio }) => ratio < 4.5);
  }, selector);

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
  for (const [width, height] of [[1280, 640], [1280, 720], [1366, 650], [1440, 780], [1536, 730], [1920, 950], [2560, 1300], [3440, 1300]]) {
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
    await openAt(page, 1280, 640);
    const size = await page.locator("#experience .detail").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(13);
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
    for (const [key, id] of Object.entries({ e: "experience", s: "skills", a: "achievements", b: "education", c: "contact" })) {
      await page.keyboard.press(key);
      await expectOnlyHighlighted(page, id);
    }
    await page.keyboard.press("h");
    await expectNothingDimmed(page);
  });
});

test.describe("small window", () => {
  for (const [width, height] of [[320, 640], [375, 812], [600, 900], [700, 900], [844, 390], [1024, 768], [1100, 600], [1279, 700], [1280, 639]]) {
    test(`scrolls down, with nav links and buttons apart, at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height);
      expect(await pageScrolls(page)).toEqual({ down: true, sideways: false });
      const covered = await page.evaluate(() => {
        const controls = [...document.querySelectorAll("nav a, .actions button")];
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

test.describe("home content", () => {
  test("says who this is, in the page and in search results", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(page.locator("h1")).toHaveText("Paawan Karwa");
    await expect(page.locator("#home .role")).toHaveText("Backend & AI Engineer");
    await expect(page).toHaveTitle("Paawan Karwa | Backend & AI Engineer");
    for (const tag of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
      await expect(page.locator(tag)).toHaveAttribute("content", "Paawan Karwa | Backend & AI Engineer");
    }
  });

  test("shows every job, skill group, achievement and contact link", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(page.locator("#experience article")).toHaveCount(3);
    await expect(page.locator("#skills h3")).toHaveText(["Languages", "Backend & Infrastructure", "AI Engineering", "Engineering"]);
    await expect(page.locator("#achievements li")).toHaveCount(4);
    for (const [name, address] of [["GitHub", /^https:\/\/github\.com\/karwap22$/], ["LinkedIn", /^https:\/\/www\.linkedin\.com\//], ["Email", /^mailto:/], ["Get in touch", /^mailto:/]]) {
      await expect(page.locator("#contact").getByRole("link", { name })).toHaveAttribute("href", address);
    }
  });

  test("gives each job its dates and the points to emphasize", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(page.locator("#experience time")).toHaveText(["July 2026 – Present", "June 2025 – June 2026", "May 2024 – July 2024"]);
    await expect(page.locator("#education time")).toHaveText("2021–2025");
    await expect(page.locator("#experience .tech")).toHaveText([
      "LLM orchestration · Tool calling · State management · Reliability",
      "Distributed ETL · Java · Spring Boot · Kafka · Event-driven processing · Access control",
      "GenAI applications · Retrieval-augmented generation · Document intelligence",
    ]);
  });

  test("shows the scale of the Accordion systems, and links the Codeforces profile", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(page.locator("#experience article").nth(1)).toContainText("The ETL platform handles 1M+ records a day, and the authorization service serves 1,000+ enterprise clients.");
    await expect(page.locator("#achievements").getByRole("link", { name: "Codeforces" })).toHaveAttribute("href", "https://codeforces.com/profile/lonelyTraveller");
    await expect(page.locator("#achievements li").nth(2)).toHaveText("Codeforces Specialist — Maximum rating 1475.");
  });

  test("uses the short introduction in the details for search engines", async ({ page }) => {
    await openAt(page, 1440, 780);
    const person = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    expect(person.description).toBe("Backend and AI engineer interested in building reliable systems, intelligent agents, and products that solve meaningful engineering problems.");
  });

  test("leaves the projects to their own page", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(page.locator("#projects, .sections a[href*='projects']")).toHaveCount(0);
    for (const name of ["Leet AI Interviewer", "Otsuka GenAI Patent Intelligence", "RAGi", "MovieLens"]) {
      await expect(page.locator("main")).not.toContainText(name);
    }
  });

  test("the two main buttons lead to the projects page and to experience", async ({ page }) => {
    await openAt(page, 1440, 780);
    await page.getByRole("link", { name: "About Me" }).click();
    await expectOnlyHighlighted(page, "experience");
    await page.getByRole("link", { name: "Explore Projects" }).click();
    await expect(page).toHaveURL(/\/projects\/$/);
  });
});

test.describe("tabs", () => {
  const currentTab = (page) => page.locator('.tabs [aria-current="page"]');

  test("lead to real pages, by click, number key and the back button", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expect(currentTab(page)).toContainText("Home");
    await page.locator(".tabs").getByRole("link", { name: "Projects" }).click();
    await expect(page).toHaveURL(/\/projects\/$/);
    await expect(currentTab(page)).toContainText("Projects");
    await page.goBack();
    await expect(currentTab(page)).toContainText("Home");
    await page.keyboard.press("2");
    await page.waitForURL(/\/projects\/$/); // waits for the page to finish loading, so its keys work
    await page.keyboard.press("1");
    await expect(currentTab(page)).toContainText("Home");
  });

  test("are the same on every page, with the open page marked", async ({ page }) => {
    for (const [i, path] of pages.entries()) {
      await openAt(page, 1440, 780, path);
      await expect(page.locator(".tabs a")).toHaveText(["1 Home", "2 Projects", "3 Blog"]);
      await expect(page.locator(".tabs a").nth(i)).toHaveAttribute("aria-current", "page");
      await expect(currentTab(page)).toHaveCount(1);
    }
  });

  test("key 3 opens the blog", async ({ page }) => {
    await openAt(page, 1440, 780);
    await page.keyboard.press("3");
    await expect(page).toHaveURL(/\/blog\/$/);
  });

  for (const width of [320, 375]) {
    test(`stay on one line with the mode switch on a ${width}px phone`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await page.route(/googletagmanager\.com|google-analytics\.com/, (route) => route.abort());
      await openAt(page, width, 700, "/blog/");
      const tabs = await page.locator(".tabs").boundingBox();
      const button = await themeSwitch(page).boundingBox();
      expect(button.y).toBeLessThan(tabs.y + tabs.height);
      expect(await pageScrolls(page)).toMatchObject({ sideways: false });
      await context.close();
    });
  }

  test("the chosen mode carries over to the other page", async ({ page }) => {
    await openAt(page, 1440, 780);
    await themeSwitch(page).click();
    await page.keyboard.press("2");
    await page.waitForURL(/\/projects\/$/);
    expect(await shownMode(page)).toBe("dark");
  });
});

test("no link on any page is a dead end", async ({ page }) => {
  for (const path of pages) {
    await openAt(page, 1440, 780, path);
    const dead = await page.evaluate(() =>
      [...document.querySelectorAll("a")]
        .filter((a) => {
          const address = a.getAttribute("href");
          return !address || address === "#" || (address.startsWith("#") && !document.querySelector(address));
        })
        .map((a) => a.textContent),
    );
    expect(dead).toEqual([]);
  }
});

test.describe("blog page", () => {
  test("says there are no posts yet, and points to the projects", async ({ page }) => {
    await openAt(page, 1440, 780, "/blog/");
    await expect(page).toHaveTitle("Blog | Paawan Karwa");
    await expect(page.locator("h1")).toHaveText("Blog");
    await expect(page.locator("main")).toContainText("No posts yet");
    await expect(page.locator("main article")).toHaveCount(0);
    await page.getByRole("link", { name: "Explore Projects" }).click();
    await expect(page).toHaveURL(/\/projects\/$/);
  });

  for (const [width, height] of [[1280, 640], [1440, 780], [2560, 1300]]) {
    test(`fits on one screen at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height, "/blog/");
      expect(await pageScrolls(page)).toEqual({ down: false, sideways: false });
      expect(await layoutProblems(page)).toEqual([]);
    });
  }

  for (const mode of ["light", "dark"]) {
    test(`text has enough contrast in ${mode} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await openAt(page, 1440, 780, "/blog/");
      expect(await faintText(page, "main *, .topbar *")).toEqual([]);
    });
  }

  test("the game opens and closes here too", async ({ page }) => {
    await openAt(page, 1440, 780, "/blog/");
    await page.getByRole("button", { name: /Feeling bored/ }).click();
    await expect(page.locator("#game-status")).toContainText("Bombs 3/3");
    await page.keyboard.press("p");
    await expect(page.locator("#game-modal")).toBeHidden();
  });
});

test.describe("projects page", () => {
  const names = ["Leet AI Interviewer", "Otsuka GenAI Patent Intelligence", "RAGi", "MovieLens Recommender"];
  // Pictures whose drawing is bigger than their frame, so part of it is cut off.
  const cutPictures = (page) => page.locator(".picture").evaluateAll((pictures) => pictures.filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map((el) => el.className));

  test("opens with the main headline", async ({ page }) => {
    await openAt(page, 1440, 780, "/projects/");
    await expect(page.locator("main .headline")).toHaveText("Building intelligent systems, from backend infrastructure to AI agents.");
  });

  test("gives the results for Leet AI Interviewer and Otsuka", async ({ page }) => {
    await openAt(page, 1440, 780, "/projects/");
    await expect(page.locator("main article").nth(0)).toContainText("Voice replies take about 0.8–1 second.");
    await expect(page.locator("main article").nth(1)).toContainText("Works across 1M+ patent documents and cut manual report preparation time by 90%.");
  });

  for (const [width, height] of [[1280, 640], [1366, 650], [1440, 780], [1920, 950], [2560, 1300]]) {
    test(`shows four cards of the same size on one screen at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height, "/projects/");
      await expect(page.locator("main h2")).toHaveText(names);
      const sizes = await page.locator("main article").evaluateAll((cards) => cards.map((card) => { const { width, height } = card.getBoundingClientRect(); return `${width.toFixed()}x${height.toFixed()}`; }));
      expect(sizes).toHaveLength(4);
      expect(new Set(sizes).size, sizes.join(", ")).toBe(1);
      expect(await pageScrolls(page)).toEqual({ down: false, sideways: false });
      expect(await layoutProblems(page)).toEqual([]);
      expect(await cutPictures(page)).toEqual([]);
    });
  }

  for (const [width, height] of [[320, 640], [375, 812], [820, 1180], [1100, 600]]) {
    test(`scrolls, with nothing cut off, at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height, "/projects/");
      expect(await pageScrolls(page)).toEqual({ down: true, sideways: false });
      expect(await cutPictures(page)).toEqual([]);
    });
  }

  for (const mode of ["light", "dark"]) {
    test(`text has enough contrast in ${mode} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await openAt(page, 1440, 780, "/projects/");
      expect(await faintText(page, "main *, .topbar *")).toEqual([]);
    });
  }

  test("the game opens here too, and keys for Home's sections do nothing", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openAt(page, 1440, 780, "/projects/");
    await page.keyboard.press("e");
    await expect(page).toHaveURL(/\/projects\/$/);
    await page.getByRole("button", { name: /Feeling bored/ }).click();
    await expect(page.locator("#game-status")).toContainText("Bombs 3/3");
    await page.keyboard.press("1"); // the page's own keys are off while the game is open
    await page.keyboard.press("p");
    await expect(page.locator("#game-modal")).toBeHidden();
    await expect(page).toHaveURL(/\/projects\/$/);
    expect(errors).toEqual([]);
  });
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
        expect(await faintText(page, "main *, .topbar *")).toEqual([]);
      });
    }
  }

  for (const mode of ["light", "dark"]) {
    test(`the accent color marks links and buttons, and nothing else, in ${mode} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      for (const path of pages) {
        await openAt(page, 1440, 780, path);
        const wrong = await page.evaluate(() => {
          const color = (el) => getComputedStyle(el).color;
          const accent = getComputedStyle(document.querySelector(".tabs [aria-current]")).backgroundColor;
          const plainLinks = [...document.querySelectorAll("main a:not(.button, .sections a)")].filter((el) => color(el) !== accent);
          const accentText = [...document.querySelectorAll("main *, .topbar *")].filter((el) => color(el) === accent && !el.closest("a, button"));
          return [...plainLinks, ...accentText].map((el) => el.textContent.trim().slice(0, 30));
        });
        expect(wrong).toEqual([]);
      }
    });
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
});

test.describe("the game's look", () => {
  const openGameAt = async (page, width, height) => {
    await openAt(page, width, height);
    await page.getByRole("button", { name: /Feeling bored/ }).click();
    await expect(page.locator("#game-status")).toContainText("Bombs 3/3");
  };

  // "light" or "dark" for the game window, and how strongly the player stands out from the board (1 to 21).
  const gameColors = (page) =>
    page.evaluate(() => {
      const rgb = (el) => getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number);
      const luminance = (color) => {
        const [r, g, b] = [...color].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const board = document.getElementById("game-board");
      const boardLight = luminance(rgb(board));
      // The player starts at 50, 46 on the game's 100 by 50 grid, so look just above that point.
      const pixels = board.getContext("2d").getImageData(board.width * 0.49, board.height * 0.87, board.width * 0.02, board.height * 0.04).data;
      let contrast = 1;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 255) continue;
        const [hi, lo] = [luminance(pixels.slice(i, i + 3)), boardLight].sort((a, b) => b - a);
        contrast = Math.max(contrast, (hi + 0.05) / (lo + 0.05));
      }
      const [red, green, blue] = rgb(document.getElementById("game-modal"));
      return { mode: red + green + blue > 380 ? "light" : "dark", contrast };
    });

  for (const mode of ["light", "dark"]) {
    test(`follows ${mode} mode, and the player stands out`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await openGameAt(page, 1440, 780);
      const colors = await gameColors(page);
      expect(colors.mode).toBe(mode);
      expect(colors.contrast).toBeGreaterThan(4.5);
    });

    for (const [width, height] of [[1440, 780], [375, 812]]) {
      test(`text has enough contrast in ${mode} mode at ${width}x${height}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: mode });
        await openGameAt(page, width, height);
        expect(await faintText(page, "#game-modal *")).toEqual([]);
      });
    }
  }

  test("picks up a mode change the next time it opens", async ({ page }) => {
    await openGameAt(page, 1440, 780);
    await page.keyboard.press("p");
    await themeSwitch(page).click();
    await page.getByRole("button", { name: /Feeling bored/ }).click();
    await expect(page.locator("#game-status")).toContainText("Bombs 3/3");
    const colors = await gameColors(page);
    expect(colors.mode).toBe("dark");
    expect(colors.contrast).toBeGreaterThan(4.5);
  });

  test("uses the page's fonts", async ({ page }) => {
    await openGameAt(page, 1440, 780);
    await expect(page.locator("#game-title")).toHaveCSS("font-family", /DynaPuff/);
    await expect(page.locator("#game-status")).toHaveCSS("font-family", /Nunito/);
    await expect(page.locator("#close-game kbd")).toHaveText("p");
  });

  for (const [width, height] of [[1440, 780], [1100, 600], [2560, 1300], [768, 1024], [650, 700], [812, 375], [375, 812], [320, 568]]) {
    test(`fits a ${width}x${height} window`, async ({ page }) => {
      await openGameAt(page, width, height);
      await page.keyboard.press("b"); // the status is at its longest while a bomb refills
      await expect(page.locator("#game-status")).toContainText("+1 in");
      const problems = await page.evaluate(() => {
        const parts = ["#game-title", "#game-status", "#close-game", "#game-board", "#game-help", ".game-bottom button"].map((part) => [part, document.querySelector(part).getBoundingClientRect()]);
        const problems = [];
        parts.forEach(([name, a], i) => {
          if (a.top < 0 || a.left < 0 || a.bottom > innerHeight || a.right > innerWidth) problems.push(`${name} leaves the window`);
          for (const [other, b] of parts.slice(i + 1)) {
            if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) problems.push(`${name} overlaps ${other}`);
          }
        });
        if (document.getElementById("game-board").clientHeight < innerHeight / 2) problems.push("the board is less than half the window");
        return problems;
      });
      expect(problems).toEqual([]);
    });
  }

  for (const [width, height] of [[1440, 780], [650, 700], [375, 812]]) {
    test(`the last picture is not stretched after losing at ${width}x${height}, and r starts again`, async ({ page }) => {
      await openGameAt(page, width, height);
      await page.keyboard.press("b");
      await expect(page.locator("#game-status")).toContainText("+1 in");
      await page.evaluate(() => { game.enemies = [{ x: game.player.x, y: game.player.y - 1 }]; });
      await expect(page.locator("#game-status")).toHaveText("Bombs 2/3 · Score 0");
      const stretch = await page.evaluate(() => {
        const board = document.getElementById("game-board");
        return Math.abs(board.width / board.clientWidth - board.height / board.clientHeight);
      });
      expect(stretch).toBeLessThan(0.01);
      await page.keyboard.press("r");
      await expect(page.locator("#game-status")).toHaveText("Bombs 3/3 · Score 0");
    });
  }
});

// The game needs a keyboard, so it is only offered where the main pointer is a mouse or trackpad.
test.describe("on touch devices", () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [device, width, height] of [["phone", 375, 812], ["phone on its side", 812, 375], ["tablet", 820, 1180], ["tablet on its side", 1180, 820]]) {
    test(`a ${device} does not offer the game, and the page still fits`, async ({ page }) => {
      await openAt(page, width, height);
      await expect(page.locator("#open-game")).toBeHidden();
      await expect(themeSwitch(page)).toBeVisible();
      expect((await pageScrolls(page)).sideways).toBe(false);
      expect(await layoutProblems(page).then((problems) => problems.filter((problem) => !problem.endsWith("leaves the window")))).toEqual([]);
    });
  }
});

test("a small laptop window still offers the game", async ({ page }) => {
  await openAt(page, 600, 700);
  await expect(page.locator("#open-game")).toBeVisible();
});
