#!/usr/bin/env node
// Auditable dependency-license and notice verification for JellyChat.
// Fails closed on missing/unknown licenses in web-src/package-lock.json or NuGet inventory.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ALLOWED_RUNTIME_NPM_LICENSES = new Set([
  "MIT",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0"
]);

export const ALLOWED_DEV_NPM_LICENSES = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC-BY-4.0"
]);

export const ALLOWED_NUGET_SPDX = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-3-Clause",
  "GPL-3.0-only"
]);

export const EXPECTED_RUNTIME_NPM_NOTICES = {
  react: "licenses/MIT-react-19.2.7.txt",
  "react-dom": "licenses/MIT-react-dom-19.2.7.txt",
  scheduler: "licenses/MIT-scheduler-0.27.0.txt"
};

export const KNOWN_NUGET_FILE_LICENSES = {
  "Diacritics@4.1.8": {
    license: "MIT",
    file: "LICENSE",
    note: "Embedded package LICENSE file (thomasgalliker/Diacritics.NET)."
  },
  "ICU4N@60.1.0-alpha.356": {
    license: "Apache-2.0",
    file: "LICENSE.txt",
    note: "Embedded LICENSE.txt with carried ICU/Unicode third-party notices (NightOwl888/ICU4N)."
  },
  "ICU4N.Transliterator@60.1.0-alpha.356": {
    license: "Apache-2.0",
    file: "LICENSE.txt",
    note: "Embedded LICENSE.txt with carried ICU/Unicode third-party notices (NightOwl888/ICU4N)."
  },
  "J2N@2.0.0": {
    license: "Apache-2.0",
    file: "LICENSE.txt",
    note: "Embedded LICENSE.txt (NightOwl888/J2N)."
  }
};

export const KNOWN_NUGET_LEGACY_URLS = {
  "Microsoft.Extensions.Caching.Memory@2.0.0": {
    licenseUrl: "https://raw.githubusercontent.com/aspnet/Home/2.0.0/LICENSE.txt",
    resolvedLicense: "Apache-2.0",
    verifiedInNuspec: false,
    note: "Legacy licenseUrl points to aspnet/Home 2.0.0 LICENSE.txt (Apache-2.0)."
  },
  "SmartAnalyzers.MultithreadingAnalyzer@1.1.31": {
    licenseUrl: "https://github.com/smartanalyzers/MultithreadingAnalyzer/blob/master/LICENSE",
    resolvedLicense: "MIT",
    verifiedInNuspec: false,
    note: "Legacy licenseUrl points to smartanalyzers/MultithreadingAnalyzer LICENSE (MIT)."
  },
  "SerilogAnalyzer@0.15.0.0": {
    licenseUrl: "https://github.com/Suchiman/SerilogAnalyzer/blob/master/LICENSE",
    resolvedLicense: "Apache-2.0",
    verifiedInNuspec: false,
    note: "Legacy licenseUrl points to Suchiman/SerilogAnalyzer LICENSE (Apache-2.0 in upstream repo; nuspec lacks SPDX expression)."
  }
};

function packageNameFromLockKey(lockKey) {
  const parts = lockKey.split("node_modules/");
  return parts[parts.length - 1];
}

export function auditNpmLock(lockData, repoRoot) {
  const errors = [];
  const warnings = [];
  const packages = lockData?.packages;
  if (!packages || typeof packages !== "object") {
    return {
      total: 0,
      runtime: [],
      dev: [],
      licenseCounts: {},
      errors: ["package-lock.json is missing a valid 'packages' object."],
      warnings
    };
  }

  const runtime = [];
  const dev = [];
  const licenseCounts = {};

  for (const [key, entry] of Object.entries(packages)) {
    if (key === "") continue;
    const name = packageNameFromLockKey(key);
    const version = entry?.version || "";
    const license = typeof entry?.license === "string" ? entry.license.trim() : "";
    const isDev = entry?.dev === true;

    if (!license) {
      errors.push(`npm package ${name}@${version} (${key}) is missing a 'license' field.`);
      continue;
    }

    licenseCounts[license] = (licenseCounts[license] || 0) + 1;

    if (isDev) {
      if (!ALLOWED_DEV_NPM_LICENSES.has(license)) {
        errors.push(`npm dev package ${name}@${version} uses unallowlisted license '${license}'.`);
      }
      if (license === "CC-BY-4.0") {
        warnings.push(`npm build-only package ${name}@${version} is ${license}; verify it is not bundled into runtime Web/jellychat.js.`);
      }
      dev.push({ key, name, version, license });
    } else {
      if (!ALLOWED_RUNTIME_NPM_LICENSES.has(license)) {
        errors.push(`npm runtime package ${name}@${version} uses unallowlisted license '${license}'.`);
      }
      const noticeRelPath = EXPECTED_RUNTIME_NPM_NOTICES[name];
      if (!noticeRelPath) {
        errors.push(`npm runtime package ${name}@${version} has no mapped verbatim license file in EXPECTED_RUNTIME_NPM_NOTICES.`);
      } else if (repoRoot && !fs.existsSync(path.join(repoRoot, noticeRelPath))) {
        errors.push(`Missing verbatim runtime license file '${noticeRelPath}' for ${name}@${version}.`);
      }
      runtime.push({ key, name, version, license, noticeFile: noticeRelPath || null });
    }
  }

  return {
    total: runtime.length + dev.length,
    runtime,
    dev,
    licenseCounts,
    errors,
    warnings
  };
}

export function auditNugetInventory(entries, options = {}) {
  const { strict = false } = options;
  const errors = [];
  const warnings = [];
  const counts = { total: 0, expression: {}, file: {}, legacyUrl: {} };

  if (!Array.isArray(entries)) {
    return {
      counts,
      errors: ["NuGet license inventory must be a JSON array."],
      warnings
    };
  }

  const seen = new Set();
  for (const item of entries) {
    const id = item?.id || "";
    const version = item?.version || "";
    const pkgKey = `${id}@${version}`;
    if (!id || !version) {
      errors.push(`NuGet entry is missing id or version: ${JSON.stringify(item)}`);
      continue;
    }
    if (seen.has(pkgKey)) {
      errors.push(`Duplicate NuGet package entry: ${pkgKey}`);
      continue;
    }
    seen.add(pkgKey);
    counts.total += 1;

    if (item.licenseType === "expression") {
      const expr = typeof item.license === "string" ? item.license.trim() : "";
      if (!expr || !ALLOWED_NUGET_SPDX.has(expr)) {
        errors.push(`NuGet package ${pkgKey} has unknown or unallowlisted SPDX license '${expr}'.`);
        continue;
      }
      counts.expression[expr] = (counts.expression[expr] || 0) + 1;
    } else if (item.licenseType === "file") {
      const known = KNOWN_NUGET_FILE_LICENSES[pkgKey];
      if (!known || known.file !== item.license) {
        errors.push(`NuGet package ${pkgKey} uses embedded file '${item.license}' without verified local mapping.`);
        continue;
      }
      counts.file[known.license] = (counts.file[known.license] || 0) + 1;
      warnings.push(`NuGet package ${pkgKey} carries embedded license file '${item.license}' (${known.license}); not shipped in plugin ZIP, verify if ever bundled.`);
    } else if (!item.licenseType && !item.license) {
      const legacy = KNOWN_NUGET_LEGACY_URLS[pkgKey];
      if (!legacy || legacy.licenseUrl !== item.licenseUrl) {
        errors.push(`NuGet package ${pkgKey} has null license and unmapped legacy licenseUrl '${item.licenseUrl || ""}'.`);
        continue;
      }
      counts.legacyUrl[legacy.resolvedLicense] = (counts.legacyUrl[legacy.resolvedLicense] || 0) + 1;
      const msg = `NuGet package ${pkgKey} uses legacy licenseUrl (${legacy.licenseUrl}) instead of SPDX expression; upstream indicates ${legacy.resolvedLicense}.`;
      if (strict) {
        errors.push(`Strict mode: ${msg}`);
      } else {
        warnings.push(msg);
      }
    } else {
      errors.push(`NuGet package ${pkgKey} has unsupported licenseType '${item.licenseType}' / license '${item.license}'.`);
    }
  }

  return { counts, errors, warnings };
}

export function auditRepoFiles(repoRoot) {
  const errors = [];
  const warnings = [];

  const requiredFiles = [
    "LICENSE",
    "ATTRIBUTION.md",
    "THIRD_PARTY_NOTICES.md",
    "assets/ATTRIBUTION.md",
    "licenses/MIT-AbhayVAshokan-2026.txt",
    "licenses/MIT-react-19.2.7.txt",
    "licenses/MIT-react-dom-19.2.7.txt",
    "licenses/MIT-scheduler-0.27.0.txt"
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(repoRoot, rel))) {
      errors.push(`Missing required provenance/license file: ${rel}`);
    }
  }

  const rootLicensePath = path.join(repoRoot, "LICENSE");
  if (fs.existsSync(rootLicensePath)) {
    const licenseText = fs.readFileSync(rootLicensePath, "utf8");
    if (!licenseText.includes("GNU GENERAL PUBLIC LICENSE") || !licenseText.includes("Version 3, 29 June 2007")) {
      errors.push("Root LICENSE must remain GNU General Public License v3.0.");
    }
  }

  const upstreamMitPath = path.join(repoRoot, "licenses/MIT-AbhayVAshokan-2026.txt");
  if (fs.existsSync(upstreamMitPath)) {
    const mitText = fs.readFileSync(upstreamMitPath, "utf8");
    if (!mitText.includes("Copyright (c) 2026 Abhay V Ashokan")) {
      errors.push("Historical MIT notice licenses/MIT-AbhayVAshokan-2026.txt is missing expected copyright line.");
    }
  }

  const bundlePath = path.join(repoRoot, "Jellyfin.Plugin.JellyChat/Web/jellychat.js");
  if (!fs.existsSync(bundlePath)) {
    errors.push("Missing built web bundle Jellyfin.Plugin.JellyChat/Web/jellychat.js.");
  } else {
    const head = fs.readFileSync(bundlePath, "utf8").slice(0, 2048);
    if (!head.startsWith("/*!")) {
      errors.push("Jellyfin.Plugin.JellyChat/Web/jellychat.js does not start with a retained /*! legal notice comment.");
    }
    if (!head.includes("Copyright (c) Meta Platforms, Inc. and affiliates.") || !head.includes("react@19.2.7") || !head.includes("react-dom@19.2.7") || !head.includes("scheduler@0.27.0")) {
      errors.push("Jellyfin.Plugin.JellyChat/Web/jellychat.js header is missing required React/ReactDOM/scheduler MIT notices.");
    }
  }

  const csprojPath = path.join(repoRoot, "Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj");
  if (fs.existsSync(csprojPath)) {
    const csproj = fs.readFileSync(csprojPath, "utf8");
    for (const marker of ["../LICENSE", "../ATTRIBUTION.md", "../THIRD_PARTY_NOTICES.md", "../licenses/**"]) {
      if (!csproj.includes(marker)) {
        errors.push(`Jellyfin.Plugin.JellyChat.csproj is missing publish content entry '${marker}'.`);
      }
    }
  }

  return { errors, warnings };
}

export function runLicenseAudit(repoRoot, options = {}) {
  const {
    nugetInventoryPath = path.join(repoRoot, ".local/inputs/license-inventory.json"),
    requireNuget = false,
    strictNuget = false
  } = options;

  const lockPath = path.join(repoRoot, "web-src/package-lock.json");
  const lockData = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const npmResult = auditNpmLock(lockData, repoRoot);
  const repoResult = auditRepoFiles(repoRoot);

  let nugetResult;
  let nugetComplete = false;
  if (fs.existsSync(nugetInventoryPath)) {
    const nugetData = JSON.parse(fs.readFileSync(nugetInventoryPath, "utf8"));
    nugetResult = auditNugetInventory(nugetData, { strict: strictNuget });
    nugetComplete = true;
  } else {
    const msg = `NuGet inventory not found at '${nugetInventoryPath}'; NuGet transitive coverage is incomplete in this checkout.`;
    nugetResult = {
      counts: { total: 0, expression: {}, file: {}, legacyUrl: {} },
      errors: requireNuget ? [msg] : [],
      warnings: requireNuget ? [] : [msg]
    };
  }

  const errors = [...repoResult.errors, ...npmResult.errors, ...nugetResult.errors];
  const warnings = [
    ...repoResult.warnings,
    ...npmResult.warnings,
    ...nugetResult.warnings,
    "Workspace browser (2 Apache-2.0) and OpenSpec (66: 54 MIT, 7 ISC, 4 BlueOak-1.0.0, 1 BSD-3-Clause) lockfiles reside outside this isolated worktree and are not re-hashed by this script."
  ];

  return {
    ok: errors.length === 0,
    nugetComplete,
    npm: {
      total: npmResult.total,
      runtimeCount: npmResult.runtime.length,
      devCount: npmResult.dev.length,
      runtime: npmResult.runtime,
      licenseCounts: npmResult.licenseCounts
    },
    nuget: nugetResult.counts,
    warnings,
    errors
  };
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const strictNuget = args.includes("--strict-nuget");
  const requireNuget = args.includes("--require-nuget");
  const nugetArgIndex = args.indexOf("--nuget-inventory");
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const nugetInventoryPath = nugetArgIndex >= 0 && args[nugetArgIndex + 1]
    ? path.resolve(args[nugetArgIndex + 1])
    : undefined;

  const report = runLicenseAudit(repoRoot, { nugetInventoryPath, requireNuget, strictNuget });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`npm components: ${report.npm.total} (runtime: ${report.npm.runtimeCount}, dev: ${report.npm.devCount})`);
    console.log(`npm licenses: ${JSON.stringify(report.npm.licenseCounts)}`);
    console.log(`NuGet inventory complete: ${report.nugetComplete} (total: ${report.nuget.total})`);
    if (report.nugetComplete) {
      console.log(`NuGet breakdown: ${JSON.stringify(report.nuget)}`);
    }
    for (const warning of report.warnings) {
      console.warn(`WARN: ${warning}`);
    }
    for (const error of report.errors) {
      console.error(`ERROR: ${error}`);
    }
  }

  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
