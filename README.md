<div align="center">

# 🌙 UMBRA
### A small observatory for a very uncertain night

**Air University · CS 301 L · Fall 2026**  
A full-stack simulation for planning telescope sites, recording field reports, and comparing possible shadow paths.

[Open the private-to-public project](https://github.com/femme20/umbra-cs301l-241830) · [Read the student report](241830_CS301L_Umbra_Student_Report_Ready.pdf)

</div>

---

## What the app does

Umbra helps a director choose a small, affordable telescope network, lets observers record **HIT**, **MISS**, or **CLOUD**, and helps an analyst review how those observations change support for a set of candidate paths. The map uses a shared distance scale and a campaign-time slider.

> **Please note:** stations, locations, and weather records are synthetic classroom data. Umbra is an educational simulation, not an observing service or a source of real astronomical or weather measurements.

## A look at the console

| Desktop planner | Phone-size planner |
|---|---|
| ![Umbra planner at desktop size](evidence/console_desktop.png) | ![Umbra planner at phone size](evidence/console_mobile.png) |

## What is included

- **Planning:** contact geometry, weather forecasts, costs, budget limits, exact feasible-plan search, and pair-by-pair score details.
- **Forecasting:** reproducible constant, logistic, and cloud-bin comparisons using a chronological synthetic-data split.
- **Observations:** revision-controlled reports, clock corrections, and Draft → Live → Sealed campaign custody.
- **Review:** stable posterior calculations, leave-one-out comparisons, historical campaign views, and machine-readable journal exports.
- **Service setup:** NestJS API, React console, SQL.js offline mode, PostgreSQL migration, optional Redis cache, Compose files, metrics, and CI configuration.
- **Evidence:** screenshots and generated JSON/TXT results under `evidence/`.

## Run locally

Requirements: Node.js 22.12+ (or Node.js 24) and npm.

```sh
npm ci
npm run build
npm test
npm start
```

Then open <http://127.0.0.1:3000/>. The default local profile uses SQL.js, so PostgreSQL and Redis are not required for a basic offline run. Use the local demonstration roles only on your own machine. Set private environment variables for any shared service; never commit `.env` files, passwords, bearer tokens, private keys, or database files.

## Reproduce the checks

```sh
npm run train
npm run evaluate
npm run verify:science
npm run debate
npm run smoke
npm run field -- data/meridian.json my-meridian
npm run check:api
```

The automated suite currently contains **51 passing tests**. The saved API-check record reports **15 checks passed** for the local offline service. Docker/PostgreSQL/Redis/two-replica operation, production load, external usability testing, and deployment still need to be run in an environment that provides those services; see the report’s action-required notes.

## Project map

| Path | Purpose |
|---|---|
| `src/` | API controllers, campaign rules, inference, optimization, persistence, and migration |
| `web/` | React interface and responsive styles |
| `data/` | Synthetic scenario, weather archive, model, and small experiment catalogues |
| `scripts/` | Training, evaluation, independent checks, replay, and local API tools |
| `tests/` | Automated scientific and campaign-contract tests |
| `ops/` | Compose support, schema, monitoring, proxy, and Postman collection |
| `evidence/` | Sanitized local outputs and the desktop/mobile screenshots shown above |

## Security and privacy

This repository is intended for the classroom simulation. Do not put real credentials or private data in it. `.gitignore` excludes environment files, private-key formats, local databases, dependency folders, generated builds, and the submission ZIP. Before publishing further changes, check the staged files and scan the commit for secrets.

## Student report

The print-ready report is [241830_CS301L_Umbra_Student_Report_Ready.pdf](241830_CS301L_Umbra_Student_Report_Ready.pdf). It records what was actually run, maps work to the exam marking guide, and clearly marks work that still needs a student action.
