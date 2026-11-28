import assert from "node:assert/strict";
import {
  api,
  engineList,
  launchEngine,
  loadPasswords,
  login,
  logout,
  modeList,
  readyMovie,
  writeReport
} from "./harness.mjs";
import {
  runCoreMediaAndAuthMatrix,
  runDisabledChatOnlyScenario,
  runLayoutsAndFullscreenScenario,
  runPermissionDeniedScenario,
  runReconnectScenario,
  runRenewalScenario
} from "./scenarios.mjs";

const defaultScenarioList = ["media", "renewal", "reconnect", "layouts", "permission-denied", "disabled"];
const optInScenarioList = ["qa-overlay", "qa-capture"];
const allValidScenarios = [...defaultScenarioList, ...optInScenarioList];

function parseList(envValue, defaultValues, label, validValues = defaultValues) {
  if (!envValue || envValue === "all") return defaultValues;
  const items = envValue.split(",").map(item => item.trim()).filter(Boolean);
  for (const item of items) {
    assert.ok(validValues.includes(item), `Invalid ${label} "${item}"; expected one of ${validValues.join(", ")}`);
  }
  assert.ok(items.length > 0, `No ${label} selected`);
  return items;
}

async function loadOptInScenarioModule(specifier, scenarioName) {
  try {
    return await import(specifier);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND") {
      throw new Error(`Opt-in scenario "${scenarioName}" requires ${specifier}, which is not present in tests/browser.`);
    }
    throw err;
  }
}

const engines = parseList(process.env.JELLYCHAT_BROWSER_ENGINE, engineList, "engine");
const modes = parseList(process.env.JELLYCHAT_BROWSER_MODE, modeList, "mode");
const scenarios = parseList(
  process.env.JELLYCHAT_BROWSER_SCENARIO,
  defaultScenarioList,
  "scenario",
  allValidScenarios
);
const screenshotDir = process.env.JELLYCHAT_SCREENSHOT_DIR || "";

const passwords = await loadPasswords();
const admin = await login(passwords, "lab-admin");
const needsSubtitles = scenarios.includes("qa-overlay");
const needsMovie = (scenarios.includes("media") && modes.includes("direct"))
  || scenarios.includes("reconnect")
  || scenarios.includes("layouts")
  || scenarios.includes("disabled")
  || needsSubtitles;
const movie = needsMovie ? await readyMovie(admin, { requireSubtitles: needsSubtitles }) : null;

const report = {
  startedAt: new Date().toISOString(),
  engines,
  modes,
  scenarios,
  screenshotDir: screenshotDir || null,
  tlsTrustByEngine: {},
  results: []
};

let failures = 0;

async function record(engine, name, fn) {
  try {
    const details = await fn();
    report.results.push({ engine, scenario: name, ...details });
    console.log(`[${engine}] ${name}: ${details.status}${details.reason ? ` (${details.reason})` : ""}`);
  } catch (err) {
    failures++;
    const message = err instanceof Error ? err.stack || err.message : String(err);
    report.results.push({ engine, scenario: name, status: "failed", error: message });
    console.error(`[${engine}] ${name}: FAILED\n${message}`);
  }
}

try {
  await api(null, "GET", "/JellyChat/Calls", undefined, [401]);

  for (const engine of engines) {
    const browser = await launchEngine(engine);
    report.tlsTrustByEngine[engine] = browser.labTlsTrust ?? null;
    console.log(`[${engine}] tlsTrust=${JSON.stringify(browser.labTlsTrust ?? null)}`);
    try {
      if (scenarios.includes("media")) {
        for (const mode of modes) {
          await record(engine, `media:${mode}`, () =>
            runCoreMediaAndAuthMatrix({ browser, engine, mode, passwords, admin, movie, screenshotDir })
          );
        }
      }
      if (scenarios.includes("renewal")) {
        await record(engine, "renewal", () =>
          runRenewalScenario({ browser, engine, passwords, screenshotDir })
        );
      }
      if (scenarios.includes("reconnect")) {
        await record(engine, "reconnect", () =>
          runReconnectScenario({ browser, engine, passwords, movie, screenshotDir })
        );
      }
      if (scenarios.includes("layouts")) {
        await record(engine, "layouts", () =>
          runLayoutsAndFullscreenScenario({ browser, engine, passwords, movie, screenshotDir })
        );
      }
      if (scenarios.includes("permission-denied")) {
        await record(engine, "permission-denied", () =>
          runPermissionDeniedScenario({ browser, engine, passwords, screenshotDir })
        );
      }
      if (scenarios.includes("disabled")) {
        await record(engine, "disabled", () =>
          runDisabledChatOnlyScenario({ browser, engine, passwords, movie, screenshotDir })
        );
      }
      if (scenarios.includes("qa-overlay")) {
        await record(engine, "qa-overlay", async () => {
          const { runQaOverlayScenario } = await loadOptInScenarioModule("./qa-overlay.mjs", "qa-overlay");
          assert.equal(typeof runQaOverlayScenario, "function", "qa-overlay.mjs must export runQaOverlayScenario");
          return runQaOverlayScenario({ browser, engine, passwords, movie, screenshotDir });
        });
      }
      if (scenarios.includes("qa-capture")) {
        await record(engine, "qa-capture", async () => {
          const { runQaCaptureScenario } = await loadOptInScenarioModule("./qa-capture.mjs", "qa-capture");
          assert.equal(typeof runQaCaptureScenario, "function", "qa-capture.mjs must export runQaCaptureScenario");
          return runQaCaptureScenario({ browser, engine, passwords, screenshotDir });
        });
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  report.finishedAt = new Date().toISOString();
  report.failures = failures;
  const reportPath = await writeReport(screenshotDir, report);
  if (reportPath) {
    console.log(`Wrote verification report to ${reportPath}`);
  }
  await logout(admin);
}

if (failures > 0) {
  process.exitCode = 1;
}
