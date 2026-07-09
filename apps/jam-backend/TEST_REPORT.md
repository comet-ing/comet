# Comet Jam Backend Test Report

## Metadata

| Field | Value |
|-------|--------|
| Date | 2026-07-09 |
| Git commit | `fba4e68` |
| Backend path | `apps/jam-backend` |
| Cartesi CLI version | `2.0.0-alpha.35` |
| OS / Docker | macOS darwin 25.5.0 / Docker |
| Application address | `0x06bdc4771664bc0cb4acaea081c0bf0048d2e9a5` |
| Machine hash | `0xe8003dd3262069dfb67d944260e3019643861d8ed3cb5f30c77e413b420e2bf4` |
| ERC1155 (JamContract) | `0xa85233C63b9Ee964Add6F2cffe00Fd84eb32338f` |
| RPC / Inspect base | `http://127.0.0.1:6751` |
| Network | Local Cartesi devnet (alpha.14 address book) |

## Summary

- **Overall**: Pass
- **Duration** (approx.): ~3 min (build + deploy + scripts)
- **Scope**: Full devnet bring-up, contract setup, advance/inspect scripts, **8 vouchers emitted and executed** across 6 Anvil accounts (`test_vouchers.sh`)

Post-migration backend (no Deroll, `@cartesi/viem@2.0.0-alpha.31`, in-repo `EtherWallet`) builds and runs correctly on CLI alpha.35 devnet.

## Environment

```bash
# Required workaround: Homebrew cartesi-machine 0.19 cannot read 0.20 images.
# Moved aside before build/run:
#   mv /opt/homebrew/bin/cartesi-machine /tmp/cartesi-machine-0.19.bak
#   mv /opt/homebrew/bin/cartesi-machine-stored-hash /tmp/cartesi-machine-stored-hash-0.19.bak

cd apps/jam-backend
yarn build
cartesi build
cartesi run
yarn build:contracts
yarn deploy:devnet:contract
bash test_comet_jam.sh
bash test_inspect.sh   # reduced: 2 browsers, 1 iteration
```

**Contract addresses (alpha.31 / devnet address book):**

| Contract | Address |
|----------|---------|
| InputBox | `0x346B3df038FE9f8380071eC6514D5a83aD143939` |
| EtherPortal | `0x8b53327575ac999bdfa8003f4b5134DFF9027516` |
| Application | `0x06bdc4771664bc0cb4acaea081c0bf0048d2e9a5` |

## Backend surface (from code scan)

### Advance (inputs)

- JSON payloads via InputBox / EtherPortal
- Actions: `jam.create`, `jam.append`, `jam.mint`, `jam.setNFTAddress`, `jam.withdraw`, ether deposits

### Inspect

- Routes: `alljams`, `jams/<id>`, `openjams`, `closedjams`, `user/<addr>`, `balance/<addr>`, `jamstats`, `nextjamid`, `nftaddress`

## Results

### Inspect scenarios

| ID | Scenario | Command / script | Result | Notes |
|----|----------|------------------|--------|-------|
| I1 | `alljams` after advance suite | curl POST inspect | Pass | 1 closed jam with 5 entries |
| I2 | `jams/0` detail | curl | Pass | Full entry list returned |
| I3 | `openjams` | curl | Pass | `[]` (jam closed) |
| I4 | `closedjams` | curl | Pass | Jam 0 listed |
| I5 | `user/<creator>` | curl | Pass | Creator + participant jams |
| I6 | `balance/<addr>` | curl | Pass | `2600000000000000000` (2 ETH deposit credited) |
| I7 | `jamstats` | curl | Pass | 1 mint, score 2.60, 5 contributors |
| I8 | Stress (2×1) all routes | `test_inspect.sh` | Pass | All requests returned `Accepted` with reports |

### Advance scenarios

| ID | Scenario | Command / script | Result | Notes |
|----|----------|------------------|--------|-------|
| A1 | Create jam | `test_comet_jam.sh` | Pass | tx success block 58 |
| A2 | Append ×4 (different accounts) | `test_comet_jam.sh` | Pass | Jam closed at 5 entries |
| A3 | Simple ether deposit (2 ETH) | `test_comet_jam.sh` | Pass | Via EtherPortal |
| A4 | Mint via ether deposit (3 ETH) | `test_comet_jam.sh` | Pass | Closed jam mint |

### Voucher scenarios (epoch close + on-chain execute)

| Index | Type | Sender (Anvil idx) | Destination | Amount / calldata | Execute tx | On-chain verify |
|-------|------|-------------------|-------------|-------------------|------------|-----------------|
| 0 | ERC1155 mint | 5 (`0x9965…`) | JamContract | `mint(addr,0)` | `0xc64c…2275` | `balanceOf(5,0)=1` |
| 1 | ETH withdraw | 0 (`0xf39f…`) | `0xf39f…` | 1 ETH | `0x3dac…2733` | L1 +1 ETH |
| 2 | ETH withdraw | 1 (`0x7099…`) | `0x7099…` | 0.5 ETH | `0xf9cd…21f6` | L1 +0.5 ETH |
| 3 | ETH withdraw | 2 (`0x3C44…`) | `0x3C44…` | 0.3 ETH | `0x942c…2417` | L1 +0.3 ETH |
| 4 | ETH withdraw | 4 (`0x15d3…`) | `0x15d3…` | 0.2 ETH | `0xb162…ad86` | L1 +0.2 ETH |
| 5 | ETH withdraw | 0 (`0xf39f…`) | `0xf39f…` | 0.5 ETH | `0x7f16…ec5f` | L1 +0.5 ETH |
| 6 | ERC1155 mint | 5 (`0x9965…`) | JamContract | `mint(addr,0)` | `0x18da…ef9f` | `balanceOf(5,0)=2` |
| 7 | ERC1155 mint | 3 (`0x90F7…`) | JamContract | `mint(addr,0)` | `0x7609…37b1` | `balanceOf(3,0)=1` |

All vouchers: emitted after advance → epoch `CLAIM_ACCEPTED` → `cartesi-rollups-cli execute jam-backend <index> --yes` inside rollups container.

### Other (portals, contracts)

| ID | Scenario | Result | Notes |
|----|----------|--------|-------|
| O1 | Deploy JamContract + set NFT address | Pass | `setupERC1155Contract.mjs` |
| O2 | NFT address input via InputBox | Pass | `jam.setNFTAddress` advance |

## Failures

None in this run.

## Recommendations

- **Upgrade cartesi-machine to 0.20.0** on the host (or keep 0.19 binaries moved aside) so `cartesi build` / `cartesi hash` / `cartesi run` work without manual PATH workarounds.
- **Pin test script addresses** to `cartesi address-book` output or read from `.env.devnet` to avoid drift on each fresh devnet.
- **Frontend migration** still pending (`@cartesi/wagmi@alpha.35`, wagmi v3).

## Appendix

### Post-test state (jam 0)

- Name: "Life is wild", 5/5 entries, closed
- 3 total mints, score 5.80
- ERC1155 token id 0: held by accounts 3 and 5 (balances 1 and 2)
- Internal balances debited correctly on withdraw; mint proceeds distributed to all contributors
