const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "tests",
  fullyParallel: true,
  workers: 4,
  use: {
    baseURL: "http://127.0.0.1:8100",
    channel: "chrome", // uses the installed Google Chrome, so no browser download is needed
  },
  webServer: {
    command: "python3 -m http.server 8100 --bind 127.0.0.1",
    url: "http://127.0.0.1:8100",
  },
});
