import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auditNpmLock, auditNugetInventory, runLicenseAudit } from "./license-audit.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("repository passes npm, notice, and local NuGet inventory checks", () => {
  const nugetPath = path.join(repoRoot, ".local/inputs/license-inventory.json");
  const report = runLicenseAudit(repoRoot, { requireNuget: fs.existsSync(nugetPath) });

  assert.equal(report.ok, true, `Unexpected audit errors: ${report.errors.join("; ")}`);
  assert.equal(report.npm.total, 182);
  assert.equal(report.npm.runtimeCount, 3);
  assert.equal(report.npm.devCount, 179);
  assert.deepEqual(
    report.npm.runtime.map((item) => `${item.name}@${item.version}`).sort(),
    ["react-dom@19.2.7", "react@19.2.7", "scheduler@0.27.0"]
  );
  assert.equal(report.npm.licenseCounts["CC-BY-4.0"], 1);

  if (fs.existsSync(nugetPath)) {
    assert.equal(report.nuget.total, 56);
    assert.deepEqual(report.nuget.expression, {
      "GPL-3.0-only": 8,
      MIT: 29,
      "BSD-3-Clause": 2,
      "Apache-2.0": 10
    });
    assert.deepEqual(report.nuget.file, { MIT: 1, "Apache-2.0": 3 });
    assert.deepEqual(report.nuget.legacyUrl, { "Apache-2.0": 2, MIT: 1 });
  }
});

test("fails closed on missing npm license metadata or unmapped runtime dependency", () => {
  const missingLicense = auditNpmLock({
    packages: {
      "": { name: "jellychat-web" },
      "node_modules/mystery": { version: "1.0.0", dev: true }
    }
  });
  assert.equal(missingLicense.errors.length, 1);
  assert.match(missingLicense.errors[0], /missing a 'license' field/);

  const unmappedRuntime = auditNpmLock({
    packages: {
      "": { name: "jellychat-web" },
      "node_modules/clsx": { version: "2.1.1", license: "MIT" }
    }
  });
  assert.equal(unmappedRuntime.errors.length, 1);
  assert.match(unmappedRuntime.errors[0], /no mapped verbatim license file/);
});

test("fails closed on unknown NuGet licenses and enforces strict mode for legacy URLs", () => {
  const unknown = auditNugetInventory([
    { id: "Unknown.Pkg", version: "1.0.0", licenseType: null, license: null, licenseUrl: "https://example.invalid/license" }
  ]);
  assert.equal(unknown.errors.length, 1);
  assert.match(unknown.errors[0], /unmapped legacy licenseUrl/);

  const legacyStrict = auditNugetInventory(
    [
      {
        id: "SerilogAnalyzer",
        version: "0.15.0.0",
        licenseType: null,
        license: null,
        licenseUrl: "https://github.com/Suchiman/SerilogAnalyzer/blob/master/LICENSE"
      }
    ],
    { strict: true }
  );
  assert.equal(legacyStrict.errors.length, 1);
  assert.match(legacyStrict.errors[0], /Strict mode/);
});
