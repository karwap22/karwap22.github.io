const { test, expect } = require("@playwright/test");

const pages = ["/", "/projects/", "/blog/"];
const sections = ["experience", "skills", "achievements", "education", "contact"];
const projects = ["leet-ai-interviewer", "otsuka", "ragi", "movielens"];
// Every address that puts something different on one screen.
const screens = [...sections.map((id) => `/#${id}`), ...projects.map((id) => `/projects/#${id}`), "/blog/"];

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

// Which sections or projects are on screen, and which link is marked as the current one.
const shownViews = (page) => page.locator("main > .view").evaluateAll((views) => views.filter((view) => view.checkVisibility()).map((view) => view.id));
const markedLinks = (page) => page.locator("main nav [aria-current='true']").evaluateAll((links) => links.map((link) => link.hash.slice(1)));

async function expectOnlyShown(page, id) {
  await expect.poll(() => shownViews(page)).toEqual([id]);
  await expect.poll(() => markedLinks(page)).toEqual([id]);
}

test.describe("landscape window", () => {
  for (const [width, height] of [[1280, 640], [1280, 720], [1366, 650], [1440, 780], [1536, 730], [1920, 950], [2560, 1300], [3440, 1300]]) {
    test(`every section and project fits on one screen at ${width}x${height}`, async ({ page }) => {
      for (const path of screens) {
        await openAt(page, width, height, path);
        expect(await pageScrolls(page), path).toEqual({ down: false, sideways: false });
        expect(await layoutProblems(page), path).toEqual([]);
      }
    });
  }

  test("job descriptions stay readable on a small laptop", async ({ page }) => {
    await openAt(page, 1280, 640);
    const size = await page.locator("#experience .detail").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(14);
  });

  test("Home starts with experience, and shows one section at a time", async ({ page }) => {
    await openAt(page, 1440, 780);
    await expectOnlyShown(page, "experience");
    for (const id of sections) {
      await page.locator("main nav").getByRole("link", { name: id }).click();
      await expectOnlyShown(page, id);
      await expect(page.locator("h1")).toBeVisible();
    }
    await page.goBack();
    await expectOnlyShown(page, "education");
  });

  test("each shortcut key opens its section", async ({ page }) => {
    await openAt(page, 1440, 780);
    for (const [key, id] of Object.entries({ s: "skills", a: "achievements", b: "education", c: "contact", e: "experience" })) {
      await page.keyboard.press(key);
      await expectOnlyShown(page, id);
    }
  });

  test("a link to a section opens that section", async ({ page }) => {
    await openAt(page, 1440, 780, "/#contact");
    await expectOnlyShown(page, "contact");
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

  test("a shortcut key scrolls to its section every time, with every section on the page", async ({ page }) => {
    await openAt(page, 375, 812);
    for (let press = 0; press < 2; press++) {
      await page.keyboard.press("e");
      await expect.poll(() => page.locator("#experience").evaluate((el) => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(5);
      expect(await shownViews(page)).toEqual(sections);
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
    await openAt(page, 1440, 780, "/#contact");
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
    await openAt(page, 1440, 780, "/#achievements");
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
    await expect(page.locator("#projects, main nav a[href*='projects']")).toHaveCount(0);
    for (const name of ["Leet AI Interviewer", "Otsuka GenAI Patent Intelligence", "RAGi", "MovieLens"]) {
      await expect(page.locator("main")).not.toContainText(name);
    }
  });

  test("the two main buttons lead to the projects page and to experience", async ({ page }) => {
    await openAt(page, 1440, 780, "/#skills");
    await page.getByRole("link", { name: "About Me" }).click();
    await expectOnlyShown(page, "experience");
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
      await expect(page.locator(".tabs a")).toHaveText(["Home", "Projects", "Blogs"], { useInnerText: true });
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
    test(`stay on one line on a ${width}px phone`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await page.route(/googletagmanager\.com|google-analytics\.com/, (route) => route.abort());
      await openAt(page, width, 700, "/blog/");
      const tops = await page.locator(".tabs a").evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      expect(await pageScrolls(page)).toMatchObject({ sideways: false });
      await context.close();
    });
  }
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

  test("lists all four projects, and shows one at a time", async ({ page }) => {
    await openAt(page, 1440, 780, "/projects/");
    await expect(page.locator("main nav b")).toHaveText(names);
    await expect(page.locator("main article h2")).toHaveText(names);
    await expectOnlyShown(page, projects[0]);
    for (const [i, id] of projects.entries()) {
      await page.locator("main nav").getByRole("link", { name: names[i] }).click();
      await expectOnlyShown(page, id);
    }
  });

  test("gives every project but MovieLens its tagline", async ({ page }) => {
    await openAt(page, 1440, 780, "/projects/");
    await expect(page.locator("main nav a")).toHaveText([
      /An AI interviewer that feels like a real technical interview\.$/,
      /Making patent intelligence more accessible with GenAI\.$/,
      /Bringing retrieval-augmented generation to the browser\.$/,
      /^\s*MovieLens Recommender\s*$/,
    ]);
  });

  test("gives the results for Leet AI Interviewer and Otsuka", async ({ page }) => {
    await openAt(page, 1440, 780, "/projects/");
    await expect(page.locator("main article").nth(0)).toContainText("Voice replies take about 0.8–1 second.");
    await expect(page.locator("main article").nth(1)).toContainText("Works across 1M+ patent documents and cut manual report preparation time by 90%.");
  });

  for (const [width, height] of [[1280, 640], [1366, 650], [1440, 780], [1920, 950], [2560, 1300]]) {
    test(`shows every picture whole and at the same size at ${width}x${height}`, async ({ page }) => {
      const sizes = [];
      for (const id of projects) {
        await openAt(page, width, height, `/projects/#${id}`);
        const { width: w, height: h } = await page.locator(`#${id} .picture`).boundingBox();
        sizes.push(`${w.toFixed()}x${h.toFixed()}`);
        expect(await cutPictures(page)).toEqual([]);
      }
      expect(new Set(sizes).size, sizes.join(", ")).toBe(1);
    });
  }

  for (const [width, height] of [[320, 640], [375, 812], [820, 1180], [1100, 600]]) {
    test(`scrolls, with nothing cut off, at ${width}x${height}`, async ({ page }) => {
      await openAt(page, width, height, "/projects/");
      expect(await pageScrolls(page)).toEqual({ down: true, sideways: false });
      expect(await shownViews(page)).toEqual(projects);
      expect(await cutPictures(page)).toEqual([]);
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
});

test.describe("dark mode", () => {
  test("is the only mode, whatever the device setting or an earlier choice", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => localStorage.setItem("theme", "light")); // left over from when there was a switch
    for (const path of pages) {
      await openAt(page, 1440, 780, path);
      expect(await shownMode(page), path).toBe("dark");
      await expect(page.locator("html")).toHaveCSS("color-scheme", "dark"); // dark scrollbars too
      await expect(page.getByRole("button", { name: /mode/i })).toHaveCount(0);
    }
  });

  test("does not wait for the script, so light colors never flash", async ({ page }) => {
    await page.route(/\/script\.js/, (route) => route.abort());
    await page.emulateMedia({ colorScheme: "light" });
    await openAt(page, 1440, 780);
    expect(await shownMode(page)).toBe("dark");
  });

  for (const [width, height] of [[1440, 780], [375, 812]]) {
    test(`text has enough contrast at ${width}x${height}`, async ({ page }) => {
      for (const path of screens) {
        await openAt(page, width, height, path);
        expect(await faintText(page, "main *, .topbar *"), path).toEqual([]);
      }
    });
  }

  test("the background is a dark grey, not black and not tinted", async ({ page }) => {
    await openAt(page, 1440, 780);
    const channels = await page.evaluate(() => getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number));
    expect(Math.min(...channels)).toBeGreaterThanOrEqual(26);
    expect(Math.max(...channels)).toBeLessThanOrEqual(44);
    expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(4);
  });

  test("only the name and the page titles use the playful font", async ({ page }) => {
    for (const path of pages) {
      await openAt(page, 1440, 780, path);
      const playful = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((el) => getComputedStyle(el).fontFamily.includes("DynaPuff")).map((el) => el.id || el.tagName));
      expect(playful, path).toEqual([path === "/" ? "name" : "H1", "game-title"]);
    }
  });

  test("the accent color marks links and buttons, and nothing else", async ({ page }) => {
    for (const path of pages) {
      await openAt(page, 1440, 780, path);
      const wrong = await page.evaluate(() => {
        const color = (el) => getComputedStyle(el).color;
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "var(--accent)";
        const accent = color(probe);
        probe.remove();
        const plainLinks = [...document.querySelectorAll("main a:not(.button, nav a)")].filter((el) => color(el) !== accent);
        const accentText = [...document.querySelectorAll("main *, .topbar *")].filter((el) => color(el) === accent && !el.closest("a, button"));
        return [...plainLinks, ...accentText].map((el) => el.textContent.trim().slice(0, 30));
      });
      expect(wrong).toEqual([]);
    }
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

  test("is dark, and the player stands out", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await openGameAt(page, 1440, 780);
    const colors = await gameColors(page);
    expect(colors.mode).toBe("dark");
    expect(colors.contrast).toBeGreaterThan(4.5);
  });

  for (const [width, height] of [[1440, 780], [375, 812]]) {
    test(`text has enough contrast at ${width}x${height}`, async ({ page }) => {
      await openGameAt(page, width, height);
      expect(await faintText(page, "#game-modal *")).toEqual([]);
    });
  }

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
      expect((await pageScrolls(page)).sideways).toBe(false);
      expect(await layoutProblems(page).then((problems) => problems.filter((problem) => !problem.endsWith("leaves the window")))).toEqual([]);
    });
  }
});

test("a small laptop window still offers the game", async ({ page }) => {
  await openAt(page, 600, 700);
  await expect(page.locator("#open-game")).toBeVisible();
});
