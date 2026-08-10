# JAM-BACKEND

Comet dApp backend for Cartesi Rollups. It runs Node.js inside the Cartesi Machine with:

- `@deroll/cmio` — native rollup I/O (advance / inspect / vouchers)
- `@riseandshaheen/libcma` — proveable Ether ledger on the accounts drive (`/dev/pmem1`), ready for contracts v3 emergency withdrawal

Jam application state stays in memory (`JamManager`). Ether balances are stored on the accounts drive; ERC-20 payment balances use an in-app wallet (libcma Phase 1 is Ether-only).

Entrypoint: `src/index.js` (bundled with [esbuild](https://esbuild.github.io); native packages kept external).

## Stack

| Package | Role |
| ------- | ---- |
| `@riseandshaheen/libcma@0.1.0-alpha.0` | Ether ledger on `/dev/pmem1` (emergency withdrawal) |
| `@deroll/cmio` | Rollup advance/inspect loop + voucher emission |
| `@cartesi/viem` | Portal contract addresses |
| In-app `Erc20Wallet` | ERC-20 deposits, mints, withdrawals |

Optional ERC-20 payment token:

```sh
PAYMENT_TOKEN_ADDRESS=0x...   # accepted ERC-20 for deposits/mints/withdrawals
PAYMENT_TOKEN_DECIMALS=18      # optional, default 18
```

## Machine / withdrawal config

`cartesi.toml` defines the root drive (Docker image) and a 4 MiB raw **accounts** drive for libcma. `[withdrawal.config]` enables foreclosure / emergency withdrawal (guardian + accounts-drive layout + `withdrawal_output_builder`).

For Ether recovery on local Anvil, deploy `devnet/contracts/EtherWithdrawalOutputBuilder.sol` and set its address as `withdrawal_output_builder` (the address-book `TestUsdWithdrawalOutputBuilder` pays TestToken, not ETH). Recompute `accounts_drive_start_index` after `cartesi build` if the flash-drive layout changes.

## Steps to run the node locally (Cartesi CLI / node v2)

> [!IMPORTANT]
> Required
>
> - `@cartesi/cli` ≥ `2.0.0-alpha.35`
> - Docker
> - Foundry ([install](https://book.getfoundry.sh/getting-started/installation))
> - A local checkout of [libcma-binding-node](https://github.com/riseandshaheen/libcma-binding-node) (or equivalent) for the riscv64 image build

1. Install packages

```sh
yarn install
```

2. Stage libcma sources into `vendor/` (required before `cartesi build`)

```sh
# either place libcma-binding-node next to the comet repo, or:
export LIBCMA_BINDING_NODE=/path/to/libcma-binding-node
./scripts/vendor-libcma.sh
```

3. Build the machine image

```sh
cartesi build
```

4. Run the app (devnet defaults are fine)

```sh
cartesi run
```

5. Copy the application address from the logs into `.env.devnet`.

6. Build and deploy the ERC1155 contract used for mint vouchers

```sh
yarn build:contracts
yarn deploy:devnet:contract
```

The printed ERC1155 address is needed by [jam-ui](../jam-ui/) env vars; a copy is also saved under `contracts/deployments`.

7. Send inputs (examples below). Helper scripts: `./test_comet_jam.sh`, `./test_inspect.sh` — update the **application address** if it changed.

### Creating a Jam

```
{"action": "jam.create","name": "myJam", "description" : "my jam desc", "mintPrice": "3", "maxEntries": 3, "genesisEntry": "Roses are red"}
```

### Append to a Jam

```
{"action": "jam.append", "jamID": 0, "entry" : "Skies are blue"}
```

### Create voucher to mint a Jam (Ether)

EtherPortal deposit with hex-encoded exec payload:

```
{"action":"jam.mint", "jamID":1}
```

### Withdraw ether from the rollup application

Amount in wei:

```
{"action":"eth.withdraw", "amount":"2000000000000000000"}
```

### Deposit ERC-20 tokens

Configure the accepted token with `PAYMENT_TOKEN_ADDRESS` or:

```
{"action":"jam.setPaymentToken", "address":"0x..."}
```

### Mint a Comet with ERC-20

ERC20Portal deposit with the same `jam.mint` exec payload (token must match the configured payment token).

### Withdraw ERC-20

Amount in token smallest units (`PAYMENT_TOKEN_DECIMALS`, default 18):

```
{"action":"erc20.withdraw", "amount":"3000000000000000000"}
```

### Inspect routes

Use `POST` with the path as the body (returns are hex-encoded). Base URL shape:

`http://127.0.0.1:8080/inspect/<application_address>`

| Body | Meaning |
| ---- | ------- |
| `jams/<id>` | Jam by ID |
| `openjams` / `closedjams` / `alljams` | Jam lists |
| `user/<address>` | Jams by creator / participant |
| `balance/<address>` | Ether balance (wei string) |
| `erc20balance/<token>/<user>` | ERC-20 balance |
| `paymenttoken` | Configured payment token |
| `jamstats` | Mint stats / scores |
| `nftaddress` | Configured ERC1155 |
| `nextjamid` | Next jam id |
| `health` | Backend / portal / payment-token smoke |
