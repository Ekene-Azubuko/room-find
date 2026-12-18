import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const { chromium } = createRequire(import.meta.url)("playwright");
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({
  baseURL: "http://127.0.0.1:" + (process.env.LAB_PORT || 3100),
});
const p = await context.newPage();
context.setDefaultTimeout(5000);
p.setDefaultTimeout(3500);
p.on("pageerror", (e) => console.log("error", e));
const click = (s) => p.locator(s).first().click(),
  act = (s) => click('[data-action="' + s + '"]'),
  input = (s) => p.locator('[data-key="' + s + '"][data-field="own_answer"]');
/** Use a complete manual answer in browser tests without making any paid calls. */
async function importExample() {
  const payload = JSON.parse(await p.locator("#work pre").textContent());
  const schema = payload.response_format.json_schema.schema.properties;
  const ids = Object.keys(schema.reasons.properties);
  await click("#work details:nth-of-type(2) summary");
  await p.locator("textarea").fill(
    JSON.stringify({
      run_id: schema.run_id.enum[0],
      reasons: Object.fromEntries(ids.map((id) => [id, "Example"])),
      ranked_tiers: [ids],
      excluded: [],
      unconfirmed: [],
      assumptions: [],
      first_choice_reason: "Equal",
      hardest_tradeoff: "Example",
    }),
  );
  await act("import");
}
for (const width of [1312, 834, 375]) {
  await p.setViewportSize({ width, height: 962 });
  await p.goto("/matrix");
  await p.locator(".cell.on").waitFor();
  /** Capture each rendered view and check horizontal fit. */
  const shot = async (key) => {
    await p.screenshot({
      path: "/tmp/rfl" + width + key + ".png",
      fullPage: true,
    });
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      0,
    );
  };
  await shot("matrix");
  await act("field:noise:0:2");
  assert.equal(await p.locator(".vector .on").first().innerText(), "0.50");
  await shot("feature");
  await act("reverse");
  await act("edit:2");
  await input("noise").selectOption("1");
  await p.locator(".grid").waitFor();
  await p.reload();
  await act("edit:2");
  assert.equal(await input("noise").inputValue(), "1");
  await act("reset");
  await p.locator(".grid").waitFor();
  await click('a[href="/agent"]');
  await p.locator('[data-scenario="baseline"]').waitFor();
  await shot("script");
  await click('[data-scenario="viewer_with_pet"]');
  await p.locator("#profiles .changed").first().waitFor();
  await p.locator("#candidate").selectOption("4");
  assert.equal(
    await p.locator("#candidate option:checked").textContent(),
    "Ellis",
  );
  await click("#create");
  assert.equal(
    await p.locator('[name="pets.own_answer"]').inputValue(),
    "has_pets",
  );
  await click("#new [data-close]");
  await click("#settings");
  await p.locator("input[name=repeats]").fill("1");
  await p.locator("#options [data-close]").click();
  await click('a[href="/agent/custom"]');
  await importExample();
  await p.locator(".ranking").waitFor();
  await shot("agent");
  const download = p.waitForEvent("download");
  await act("download");
  const file = await download;
  const report = JSON.parse(await readFile(await file.path()));
  assert.equal(report.mode, "import");
  await act("inspect");
  await p.locator(".grid").waitFor();
  await p.goBack();
  await p.locator(".ranking").waitFor();
  await p.getByText("Imported response").waitFor();
  console.log(width, report.metrics.app_top, report.metrics.agent_top);
}
await p.goto("/agent/custom");
await p.locator("#viewer").selectOption("2");
await p.locator("#viewer").waitFor();
await p.route("**/api/import", async (r) => {
  const response = await r.fetch();
  await new Promise((done) => setTimeout(done, 600));
  await r.fulfill({ response });
});
await importExample();
await input("noise").selectOption("4");
await p.waitForTimeout(900);
assert.equal(await p.locator(".ranking").count(), 0);
await act("reset");
await p.locator("#viewer").waitFor();
const second = await p.context().newPage();
await second.goto("/matrix");
await second.locator(".grid").waitFor();
await input("noise").selectOption("4");
await second.waitForFunction(
  () => document.querySelector("[data-key=noise]").value === "4",
);
await act("reset");
await second.waitForFunction(
  () => document.querySelector("[data-key=noise]").value === "2",
);
await second.locator("#advanced summary").click();
await second.locator("[data-key=budget_min]").fill("1200");
await second.locator("[data-key=budget_max]").fill("1500");
await second.locator("[type=date][data-key=move_in_date]").fill("2027-06-01");
await second.locator(".grid").waitFor();
await second.locator("[data-action=reset]").click();
await second.locator(".grid").waitFor();
assert.equal(await second.locator("[data-key=budget_min]").inputValue(), "");
console.log("Stale responses, sync, housing and reset passed");
await browser.close();
