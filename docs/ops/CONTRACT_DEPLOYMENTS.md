# Smart-contract deployment record

Canonical, dated record of on-chain deployments for `ludo-base`.

> **Source of truth for live values:** `contracts/.env` (gitignored). Grep it for
> `*_ADDRESS` (backend / forge) or `NEXT_PUBLIC_*_ADDRESS` (Next.js app). This file is the
> **committed "last known good as of `<date>`" snapshot** used for verification, handoff, and
> disaster recovery. It WILL lag a redeploy — always re-grep `.env` before acting on an address,
> and update this file after every (re)deploy.

## How to maintain this file

After any deploy (`--broadcast`):
1. Update `contracts/.env`, `.env.local`, and `contracts/.env.content-only` with the new `*_ADDRESS` values.
2. Append a row to **History** (date · action · tx hash / note).
3. Refresh the **Current deployment** block and bump the "as of" date.
4. (Optional) update `BASE_RPC`/`SEPOLIA_RPC` references if the network changed.

## Networks

| Name | Chain ID | RPC (`$SEPOLIA_RPC` / `$BASE_RPC`) | Explorer | Notes |
|---|---|---|---|---|
| Base Sepolia | 84532 | `https://sepolia.base.org` | `sepolia.basescan.org` | testnet target; EVM `cancun` + Base precompiles (use **`base-forge`** for B20 CHIPS) |
| Base mainnet | 8453 | `https://mainnet.base.org` | `basescan.org` | production — not yet deployed here |

## Accounts & keystores

| Role | Keystore | Address |
|---|---|---|
| Deployer / Owner / Op / Voucher signer | `mydeployer` | `0xbcCa5DcBF293D98A627fD3814D5AE8249bB1DFaF` |

- This one address is `DEPLOYER_ADDRESS`, `GAME_OWNER`, and `MISSION_OP_KEY` in `contracts/.env`.
- `MISSION_OP_PRIVATE_KEY` (backend voucher signer) **is** the `mydeployer` private key — keep it in
  server env only; never commit it.
- The deploy keystore is named **`mydeployer`** (NOT `deployer`). The runner and npm scripts default to it.

## Current deployment — Base Sepolia (as of 2026-12-03)

| Contract | Address | Env var(s) | Verify |
|---|---|---|---|
| CHIPS (B20 token) | `0xB200000000000000000000821408122b9Ed3d05B` | `CHIPS_ADDRESS`, `NEXT_PUBLIC_CHIPS_ADDRESS` | existing |
| ClaimHub | `0x9C974e80D3aA806864f33FCA32d35BD29Cb18DbE` | `CLAIM_HUB_ADDRESS`, `NEXT_PUBLIC_CLAIM_HUB_ADDRESS` | Basescan · Sourcify |
| MatchPool | `0xd832D8da5F9196296E29a9EE2473E722DB81af83` | `MATCH_POOL_ADDRESS`, `NEXT_PUBLIC_MATCH_POOL_ADDRESS` | Basescan · Sourcify |
| ArenaVault | `0xadace69584e7c301d177636101277F7f0a53a9F0` | `ARENA_VAULT_ADDRESS`, `NEXT_PUBLIC_ARENA_VAULT_ADDRESS` | Basescan · Sourcify |
| MissionSystem | `0x0055bcf6B6102AaEE33E27537cbAC8209f7C4509` | `MISSION_SYSTEM_ADDRESS`, `NEXT_PUBLIC_MISSION_SYSTEM_ADDRESS` | Basescan · Sourcify |
| MissionClaim | `0x1A3371805ACff5eea1B1A5C9A231a7d9d78Cacd9` | `MISSION_CLAIM_ADDRESS`, `NEXT_PUBLIC_MISSION_CLAIM_ADDRESS` | Basescan · Sourcify |
| ClanClaim | `0x72c1EFe1d56d1dB2E4Ce7452835636c622Cc1802` | `CLAN_CLAIM_ADDRESS`, `NEXT_PUBLIC_CLAN_CLAIM_ADDRESS` | Basescan · Sourcify |
| SeasonClaim | `0x1A27120eab8638e40ed8eEf60fAe13cC18277bd3` | `SEASON_CLAIM_ADDRESS`, `NEXT_PUBLIC_SEASON_CLAIM_ADDRESS` | Basescan · Sourcify |
| LegacyClaim | `0x6f9E12D5F9d81132214cdA8369410ab7c187227F` | `LEGACY_CLAIM_ADDRESS`, `NEXT_PUBLIC_LEGACY_CLAIM_ADDRESS` | Basescan · Sourcify |

**Wiring:** `MatchPool.setClaimHub → ClaimHub (0x9C97…DbE)`. All core v2 contracts inherit `Ownable2StepPausable` (`owner` = `0xbcCa5…`) and are verified on Basescan and Sourcify.

**MissionSystem state (2026-12-03):** 23 missions registered (6 daily + 6 weekly + 11 onboarding); per-period ceiling 100,000 CHIPS; `minReserve` 0; funded 9,890 CHIPS (rolled over from paused v1 `0xdfB78…2C6`, `availableReserves` = 9,890 CHIPS); `progressOracle` = `0xCE2C06…`; `paused` false.

## History

| Date | Action | Detail |
|---|---|---|
| 2026-10-16 | Deploy MatchPool, MissionClaim, SeasonClaim, LegacyClaim | `--broadcast --verify` on 84532; all verified on Basescan + Sourcify |
| 2026-10-16 | `npm run claim:init` | 23 missions, ceiling 100k, minReserve 500, day+week windows opened |
| 2026-10-16 | `npm run claim:fund` (500 CHIPS) | `approve` + `fund` landed on 84532 |
| 2026-11-17 | Deploy ClanClaim (`0xF3570340E2A298Bf5424efC9C62E464528DA6df0`) | Non-custodial war escrow, Clan Treasury sub-ledger & EIP-712 pull claims on 84532 |
| 2026-12-03 | Deploy v2 `MatchPool`, `ClaimHub`, `ArenaVault`, `ClanClaim`, `MissionSystem` | Solidity v2 security hardening (`Ownable2StepPausable`, zero-amount guards, replay/sweep hardening); paused & drained old `MissionSystem` (`9,890 CHIPS`), initialized 23 missions and funded `9,890 CHIPS` on `0x0055…4509` |

## Tooling conventions (non-obvious — capture so they aren't re-learned)

- **Deploy keystore is `mydeployer`**, not `deployer`. The deploy runner (`scripts/deploy-contracts.sh`)
  and the `claim:*` npm scripts default to it.
- **CHIPS is the B20 token.** Any forge script that *calls* CHIPS (`approve`, `transferFrom`, `fund`)
  must run under **`base-forge`**, not `forge` — vanilla forge's EVM does not implement the Base
  precompiles and reverts with `EvmError: OpcodeNotFound` on `CHIPS.approve`. Deploy/configure scripts
  that only *pass* `CHIPS_ADDRESS` to a constructor are fine with `forge`. (`base-forge` is the
  Base build of forge with `FOUNDRY_BASE=true`; see `contracts/foundry.toml`.)
- **npm scripts self-resolve foundry** (`PATH=$HOME/.foundry/bin:$PATH`) and **self-load `contracts/.env`**
  (`set -a && . ./.env`), so there is no need to `source .env` or `export PATH` before `npm run claim:*`.
- **EVM version** is pinned to `cancun` in `contracts/foundry.toml`; the `OpcodeNotFound` issue was a
  *B20 precompile*, not a hardfork mismatch (bumping `--evm-version prague` did not fix it).

## Verify a live contract

```bash
cast call "$MISSION_CLAIM_ADDRESS" "opKey()(address)"                 --rpc-url "$SEPOLIA_RPC"
cast call "$MISSION_CLAIM_ADDRESS" "availableReserves()(uint256)"     --rpc-url "$SEPOLIA_RPC"
cast call "$CHIPS_ADDRESS" "balanceOf(address)(uint256)" "$MISSION_CLAIM_ADDRESS" --rpc-url "$SEPOLIA_RPC"
```
