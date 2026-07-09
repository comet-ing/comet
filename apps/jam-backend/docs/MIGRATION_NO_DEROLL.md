# Migration: Remove Deroll, use native Rollups v2 stack

**Status:** Backend migrated (frontend pending)  
**Date:** 2026-07-09  
**Scope:** `apps/jam-backend` (+ coordinated bumps in `apps/jam-ui`)

This document describes how to replace `@deroll/app` and `@deroll/wallet` with a
small in-repo Ether wallet and the Cartesi CLI JavaScript backend patterns
defined in the `cartesi-workflow` skill pack (primarily `cartesi-backend-js-ts`
and `cartesi-backend-core`).

---

## Why migrate

1. **Contract address drift** — `@deroll/wallet@2.0.0-alpha.4` pins
   `@cartesi/viem@2.0.0-alpha.28`, which embeds an older devnet address book.
   `@cartesi/cli@2.0.0-alpha.35` + rollups-node `2.0.0-alpha.12` deploy
   **devnet alpha.14** contracts with different portal and InputBox addresses.

2. **Unnecessary dependency surface** — Comet only uses Ether deposits,
   withdrawals, internal transfers, and balance reads. Deroll also ships ERC-20 /
   ERC-721 / ERC-1155 wallet logic that Comet does not use.

3. **Simpler upgrade path** — Pinning `@cartesi/viem@2.0.0-alpha.31` and owning
   a ~100-line `EtherWallet` module keeps the backend aligned with
   `cartesi address-book` / SDK deployments without waiting on Deroll releases.

4. **Framework direction** — `@deroll/app@2.0.0-alpha.6+` moves to CMIO /
   `@tuler/node-libcmt`; staying on alpha.4 blocks toolchain upgrades. The CLI
   JavaScript template pattern (`openapi-fetch` + `/finish` loop) is the
   long-term Rollups v2 baseline.

---

## Target toolchain

Pin **explicit pre-release versions** (do not use floating `@alpha` tags — see
`cartesi-frontend` skill).

| Component | Current | Target |
| --------- | ------- | ------ |
| `@cartesi/cli` | `2.0.0-alpha.35` (local) | `2.0.0-alpha.35` or newer |
| rollups-node | `2.0.0-alpha.12` (via SDK) | same |
| `@cartesi/viem` (backend) | `2.0.0-alpha.28` | **`2.0.0-alpha.31`** |
| `@cartesi/viem` (UI) | `2.0.0-alpha.28` | **`2.0.0-alpha.31`** (direct pin; also pulled by wagmi) |
| `@cartesi/wagmi` (UI) | `2.0.0-alpha.32` | **`2.0.0-alpha.35`** |
| `wagmi` (UI) | `^2.9.11` | **`^3.0.0`** (peer of `@cartesi/wagmi@alpha.35`) |
| `react` / `react-dom` (UI) | `^18` | **`^19`** (peer of `@cartesi/wagmi@alpha.35`) |
| `@deroll/app` | `2.0.0-alpha.4` | **remove** |
| `@deroll/wallet` | `2.0.0-alpha.4` | **remove** |
| cartesi-machine emulator | `0.19.0` on PATH (local) | **`0.20.0`** (required by CLI alpha.35) |

`@cartesi/wagmi@2.0.0-alpha.35` depends on `@cartesi/viem@2.0.0-alpha.31`, so
backend and UI share the same contract address book when both are pinned.

Verify versions and addresses after upgrade:

```sh
pnpm view @cartesi/wagmi versions --json   # confirm alpha.35 is latest
pnpm view @cartesi/viem versions --json
cartesi address-book                       # local devnet from running CLI
cartesi run --dry-run                      # inspect compose env for contract vars
```

---

## Contract addresses (`@cartesi/viem` alpha.31 vs alpha.28)

`@cartesi/viem@2.0.0-alpha.31` matches **CLI alpha.35 local devnet**
(`cartesi/sdk:0.12.0-alpha.41` / devnet alpha.14):

| Contract | alpha.28 (current) | alpha.31 (target, local devnet) |
| -------- | ------------------ | ------------------------------- |
| EtherPortal | `0xA632c5c05812c6a6149B7af5C56117d1D2603828` | `0x8b53327575ac999bdfa8003f4b5134DFF9027516` |
| InputBox | `0x1b51e2992A2755Ba4D6F7094032DF91991a0Cfac` | `0x346B3df038FE9f8380071eC6514D5a83aD143939` |

**Hosted Base Sepolia** (`base-sepolia.rollups.cartesi.io`) may still use the
alpha.28-era addresses. For production / fly deployments, confirm with the
operator or on-chain before changing env vars.

**Rule:** import portal and InputBox addresses from `@cartesi/viem/abi` (alpha.31
for local dev). Allow optional env overrides for hosted chains:

| Env var | Used by | Purpose |
| ------- | ------- | ------- |
| `ETHER_PORTAL_ADDRESS` | backend (new) | override bundled EtherPortal |
| `NEXT_PUBLIC_ETHER_PORTAL_ADDRESS` | UI (existing) | same for frontend mints |
| `INPUTBOX_CONTRACT_ADDRESS` | scripts / cron | InputBox for `addInput` txs |

Remove `CARTESI_BLOCKCHAIN_WS_ENDPOINT` from backend `.env` — rollups-node
alpha.12 no longer supports it (CLI alpha.35 dropped it from compose).

---

## What Deroll provides today vs replacement

### `@deroll/app` → `/finish` loop + output helpers

| Deroll API | Comet usage | Replacement |
| ---------- | ----------- | ----------- |
| `createApp({ baseUrl })` | HTTP client to rollup server | `openapi-fetch` client on `ROLLUP_HTTP_SERVER_URL` |
| `app.addAdvanceHandler(fn)` | jam + deposit logic | `handleAdvance()` called from `/finish` loop |
| `app.addInspectHandler(fn)` | jam queries | `handleInspect()` called from `/finish` loop |
| `app.createReport({ payload })` | inspect responses, errors | `POST /report` helper |
| `app.createVoucher({ destination, value, payload })` | withdraw + mint | `POST /voucher` helper |
| `app.start()` | poll loop | explicit `while (true) { POST /finish … }` |

Follow the TypeScript bootstrap in `cartesi-backend-js-ts` (finish-loop rules).
Comet can stay JavaScript; no TypeScript migration required unless desired.

### `@deroll/wallet` → `src/EtherWallet.js`

Comet only needs these wallet operations:

| Deroll method | Comet call sites | `EtherWallet` replacement |
| ------------- | ---------------- | ------------------------- |
| `wallet.handler({ metadata, payload })` | ether deposit crediting (`index.js` L55, L171) | `creditEtherDeposit(payload)` — decode packed deposit, credit `sender` |
| `wallet.etherBalanceOf(address)` | mint balance check, inspect `balance/…`, withdraw | `getBalance(address)` |
| `wallet.withdrawEther(address, amount)` | `eth.withdraw` action | `withdrawEther(address, amount)` → returns voucher fields |
| `wallet.transferEther(from, to, amount)` | `JamManager.updateCreatorsBalance` | `transferEther(from, to, amount)` — internal L2 ledger only |

**Not needed for Comet:** ERC-20 / ERC-721 / ERC-1155 deposit handlers, portal
detection beyond EtherPortal, or `wallet.handler` for the deprecated dApp address
relay (`0xF5DE…`).

### Ether deposit payload (Rollups v2)

EtherPortal deposits use a **packed prefix** (per `cartesi-backend-js-ts`):

```
sender  — 20 bytes (offset 0)
value   — 32 bytes (offset 20)
execLayerData — optional ABI tail (offset 52)
```

Decode with `viem` `slice` / `hexToString` (already done in `index.js` for mint
exec payload). Crediting logic:

```js
const sender = getAddress(slice(payload, 0, 20));
const value = BigInt(slice(payload, 20, 52));
wallet.credit(sender, value);
```

Dispatch deposits when `getAddress(metadata.msg_sender) === etherPortalAddress`.

### Ether withdrawal voucher

Match Deroll / asset-handling docs: decrease balance **before** emitting voucher.

```js
// voucher shape for POST /voucher
{
  destination: userAddress,   // recipient on L1
  value: padHex(amount, { size: 32 }),
  payload: "0x",               // zeroHash — plain ETH transfer
}
```

---

## Code changes (planned)

### New files

| File | Responsibility |
| ---- | -------------- |
| `src/EtherWallet.js` | In-memory `Map<address, bigint>` balances; credit, transfer, withdraw, getBalance |
| `src/rollupServer.js` | `createReport`, `createVoucher`, `createNotice`; `/finish` poll loop |
| `src/handlers/advance.js` | Advance routing (portal → jam actions) — optional split from `index.js` |
| `src/handlers/inspect.js` | Inspect routes — optional split |

Keep the first iteration minimal: `EtherWallet.js` + inline finish loop in
`index.js` is acceptable.

### Backend (done)

- [x] Bump `@cartesi/viem` to `2.0.0-alpha.31`
- [x] Remove `@deroll/app` and `@deroll/wallet`
- [x] Add `src/EtherWallet.js` (credit, transfer, withdraw)
- [x] Add `src/rollupServer.js` (`/finish` loop + output helpers)
- [x] Rewrite `src/index.js` without Deroll
- [x] Update `src/JamManager.js` for `etherWallet.transfer`
- [x] `ETHER_PORTAL_ADDRESS` env override supported
- [x] `yarn build` (esbuild bundle) passes
- [x] Remove `deroll-packages/`, `scripts/copy-deroll.sh`, `docs/OLD.MD`, stale `yarn.lock`
- [ ] `cartesi build` (requires cartesi-machine `0.20.0` on PATH)
- [ ] Full test suite against running node

### Frontend (pending)

| File | Changes |
| ---- | ------- |
| `apps/jam-ui/package.json` | Pin `@cartesi/wagmi@2.0.0-alpha.35`, `@cartesi/viem@2.0.0-alpha.31`, `wagmi@^3`, `react@^19`; upgrade RainbowKit if needed (see below) |
| `apps/jam-ui/src/providers/walletProvider.tsx` | Wagmi v3 config / connector setup; verify `CartesiProvider` + `createConfig` API |
| `apps/jam-ui/src/**/*.tsx` | Wagmi v3 hook migrations (`useWriteContract`, `useAccount`, etc.) |
| `apps/jam-ui/wagmi.config.ts` | Re-run `yarn codegen` after viem bump |
| `apps/jam-ui/.env.template` | Update default InputBox + EtherPortal for local devnet alpha.14 |
| `apps/jam-ui/.env.selfhosted` | Review: keep hosted addresses or switch if node was redeployed |
| `TEST_CASES.md` / `README.md` | Document `cartesi address-book` workflow |

### Removed code and directories

- `import { createApp } from "@deroll/app"`
- `import { createWallet } from "@deroll/wallet"`
- `dapp_address_relay_contract` handler block — dead on Rollups v2
- `deroll-packages/` — local Deroll link copies (removed)
- `scripts/copy-deroll.sh` — Deroll copy helper (removed)
- `docs/OLD.MD` — Nonodo / linked-Deroll runbook (removed)
- `apps/jam-backend/yarn.lock` — redundant standalone lockfile; monorepo root `yarn.lock` is canonical

---

## `EtherWallet` API sketch

```js
export class EtherWallet {
  /** @type {Map<string, bigint>} */
  #balances = new Map();

  getBalance(address) { … }
  credit(address, amount) { … }           // deposit
  transfer(from, to, amount) { … }        // internal, no voucher
  withdraw(address, amount) {              // debit + return voucher object
    return { destination: address, value: padHex(amount, { size: 32 }), payload: "0x" };
  }
}
```

Determinism rules (from `cartesi-backend-core`):

- No `Date.now()` in balance logic (inspect may read balances; advance already
  uses `metadata.block_timestamp` for jam entries — keep that pattern).
- Validate amounts; throw on underflow (mirror current Deroll behavior).
- Inspect handlers must not mutate wallet state.

---

## Finish loop sketch

Replace `app.start()` with:

```js
const { POST } = createClient({ baseUrl: rollupServerUrl });
let status = "accept";

while (true) {
  const { data, response } = await POST("/finish", { body: { status }, parseAs: "text" });
  if (response.status !== 200 || !data) continue;

  const request = JSON.parse(data);
  if (request.request_type === "advance_state") {
    status = await handleAdvance(request.data);
  } else if (request.request_type === "inspect_state") {
    status = await handleInspect(request.data);
  }
}
```

Handler return values: `"accept"` | `"reject"` (same as Deroll).

---

## Frontend impact

### Cartesi packages

Pin the official pre-release pair:

```json
{
  "@cartesi/viem": "2.0.0-alpha.31",
  "@cartesi/wagmi": "2.0.0-alpha.35"
}
```

`@cartesi/wagmi@2.0.0-alpha.35` peer dependencies:

| Peer | Required | Comet today |
| ---- | -------- | ----------- |
| `wagmi` | `^3.0.0` | `^2.9.11` — **must upgrade** |
| `react` | `^19.0.0` | `^18` — **must upgrade** |
| `viem` | `^2.0.0` | `^2` — OK |
| `@tanstack/react-query` | `^5.0.0` | `^5.40.1` — OK |

### Wagmi v3 migration (UI)

Follow [wagmi v2 → v3 guide](https://wagmi.sh/react/guides/migrate-from-v2-to-v3).
Comet touchpoints:

| File | Hooks / APIs used |
| ---- | ----------------- |
| `walletProvider.tsx` | `createConfig`, `WagmiProvider`, `CartesiProvider`, RainbowKit connectors |
| `JamDetail.tsx` | `useWriteContract`, `useWaitForTransactionReceipt` |
| `useAddInput.ts` | `useAccount`, `useWalletClient` |
| `VouchersView.tsx` | `useAccount`, `useWaitForTransactionReceipt` |
| `queries.tsx` | `useOutputs` from `@cartesi/wagmi` |
| Various | `useAccount`, `useConfig`, `useConnect` |

Wagmi v3 makes wallet connector SDKs **optional peer deps** — install only the
connectors Comet uses (MetaMask, WalletConnect, Coinbase, Trust).

### RainbowKit compatibility

`@rainbow-me/rainbowkit@2.2.x` (latest on npm) peers on **`wagmi@^2.9.0`**, which
conflicts with `@cartesi/wagmi@alpha.35`.

Options (pick one during implementation):

1. **RainbowKit v3** — when available on npm (targets wagmi v3); preferred long-term.
2. **Community wagmi-v3 build** — temporary fork if v3 is not yet published
   (`@rainbow-me/rainbowkit@github:phelix001/rainbowkit#v2.2.10-wagmi3`).
3. **Drop RainbowKit** — use wagmi v3 injected connectors only (smallest diff,
   fewer wallet options).

Document the chosen option in `jam-ui/README.md` when implementing.

### Unchanged frontend behavior

- `useEtherPortalAddress()` already supports `NEXT_PUBLIC_ETHER_PORTAL_ADDRESS`.
- `wagmi.config.ts` codegen reads `etherPortalAddress` from viem — re-run
  `yarn codegen` after viem bump.
- Jam action JSON schema and inspect route strings are unchanged.
- `cannon:inspect` script (`cartesi-rollups:2.0.0-rc.17`) is optional — viem
  alpha.31 already bundles the alpha.14 devnet address book.

---

## Testing plan

Aligned with `cartesi-local-dev` + existing `TEST_CASES.md`:

### Prerequisites

```sh
cartesi --version          # >= 2.0.0-alpha.35
cartesi-machine --version  # >= 0.20.0
cd apps/jam-backend
yarn install
cartesi build
cartesi run
```

### Regression suite

| Area | Cases | Expected |
| ---- | ----- | -------- |
| Ether deposit | P01, P02, P03 | Balance increases via portal |
| Ether withdraw | A14–A17 | Voucher emitted; balance decreases |
| Mint via portal | P07, P08 | Balance debited; ERC1155 voucher created |
| Mint proceeds split | post-mint | `transferEther` to participants |
| Inspect `balance/…` | I09 | Returns correct wei string |
| Inspect jams | I01–I08, I11–I25 | Unchanged |
| Invalid payloads | A06, A07, I10 | Same accept/reject semantics |

Run `./test_comet_jam.sh` and `./test_inspect.sh` after updating embedded
application address.

### Address verification checklist

- [ ] `cartesi address-book` EtherPortal matches `@cartesi/viem/abi` import
- [ ] UI `NEXT_PUBLIC_ETHER_PORTAL_ADDRESS` matches (if set)
- [ ] `setupERC1155Contract.mjs` InputBox matches local node
- [ ] Backend credits deposits (portal sender recognized)

---

## Rollout phases

Per `cartesi-workflow`:

| Phase | Skill | This migration |
| ----- | ----- | -------------- |
| 2 — Backend | `cartesi-backend-js-ts` | Implement `EtherWallet` + finish loop |
| 3 — L1 | `cartesi-contracts` | viem alpha.31 address book |
| 4 — Frontend | `cartesi-frontend` | viem/wagmi bump, env template |
| 5 — Local test | `cartesi-local-dev` | `cartesi build/run`, test scripts |
| 6 — Deploy | `cartesi-deploy` | Rebuild machine image; redeploy snapshot |

**Suggested order:**

1. **Backend:** bump `@cartesi/viem` to `2.0.0-alpha.31`; remove `@deroll/*`.
2. **Backend:** add `EtherWallet.js`; replace Deroll finish loop in `index.js`.
3. **Backend:** `yarn build` + `cartesi build`; run backend test scripts.
4. **Frontend:** pin `@cartesi/wagmi@2.0.0-alpha.35` + `@cartesi/viem@2.0.0-alpha.31`.
5. **Frontend:** upgrade `wagmi` v3, `react` 19; resolve RainbowKit (see above).
6. **Frontend:** migrate wagmi hooks; re-run `yarn codegen`; update env templates.
7. End-to-end test (create jam, deposit, mint, withdraw, vouchers list).
8. Rebuild and publish backend snapshot if used for deploy.

---

## Risks and open questions

| Risk | Mitigation |
| ---- | ---------- |
| Hosted Sepolia still on old contracts | Keep env overrides; confirm with operator before prod bump |
| In-memory wallet not persisted across machine restarts | Same as today with Deroll — state lives in machine RAM; node replays inputs on restart |
| `JamManager.updateCreatorsBalance` uses `fromAddress` as debit account | Preserve Deroll semantics: debit minter, credit participants |
| Emulator 0.19 on PATH breaks `cartesi build` | Upgrade or remove standalone `cartesi-machine`; CLI requires 0.20 |
| Mint voucher `value` field uses zero wei + ERC1155 calldata | No change — keep existing `encodeFunctionData` path |
| `@cartesi/wagmi@alpha.35` requires wagmi v3 + React 19 | Plan UI upgrade as part of migration; not backend-only |
| RainbowKit 2.2.x incompatible with wagmi v3 | Upgrade to RainbowKit v3, use community build, or drop RainbowKit |
| Wagmi v3 optional connector deps | Install MetaMask / WalletConnect / Coinbase SDKs explicitly |
| Next.js 14 + React 19 | Verify Next 14.2 compatibility or bump Next if build fails |

---

## References

- Skill routing: `.agents/skills/cartesi-workflow/SKILL.md`
- JS backend patterns: `.agents/skills/cartesi-backend-js-ts/SKILL.md`
- Backend determinism: `.agents/skills/cartesi-backend-core/SKILL.md`
- Frontend package pins: `.agents/skills/cartesi-frontend/SKILL.md`
- [Asset handling (Rollups v2)](https://docs.cartesi.io/cartesi-rollups/2.0/development/asset-handling/)
- [Ether wallet tutorial](https://docs.cartesi.io/cartesi-rollups/2.0/tutorials/ether-wallet/)
- [Migrate wagmi v2 → v3](https://wagmi.sh/react/guides/migrate-from-v2-to-v3)
- `@cartesi/wagmi@2.0.0-alpha.35` — [npm](https://www.npmjs.com/package/@cartesi/wagmi/v/2.0.0-alpha.35)
- `@cartesi/viem@2.0.0-alpha.31` — [npm](https://www.npmjs.com/package/@cartesi/viem/v/2.0.0-alpha.31)
- CLI alpha.35 release: pairs with rollups-node alpha.12, emulator 0.20, devnet alpha.14
