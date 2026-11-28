# Development Lab

## Purpose

Provide a reproducible local baseline and an isolated environment for future integration tests.

## Requirements

### Requirement: Workspace-local state and reproducible build

The lab SHALL publish a development build of the pinned JellyChat checkout with isolated build and runtime containers.

#### Scenario: Build and start the lab

- **WHEN** the developer runs the workspace start command
- **THEN** the Jellyfin and Coturn lab endpoints bind to loopback by default
- **AND** the development plugin and persistent lab data are stored under the workspace
- **AND** two non-administrator Jellyfin users are available for testing

### Requirement: Baseline verification

The workspace SHALL document and execute the upstream test commands and a local integration smoke test.

#### Scenario: Verify the unmodified plugin

- **WHEN** the developer runs baseline tests and smoke checks against lab containers
- **THEN** test results cover the frontend, release tooling, .NET backend, and two authenticated SyncPlay members exchanging messages
