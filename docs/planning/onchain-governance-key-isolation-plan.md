# Onchain Governance, Key Role Isolation & `MissionSystem` Reserve Floor (Plan B — Deferred)

> **Status:** Deferred standalone security runbook. Do **not** execute during routine Wave 6–10 app work; execute prior to Base Mainnet (`8453`) launch and dry-run completely on Base Sepolia (`84532`) first.
>
> **Approved Architecture Decisions:**
> - **Two separate 3-of-5 Safe multisigs:** `Governance Safe` (contract `owner`, emergency pause, role rotation) and `Treasury Safe` (`protocolTreasury`, `NEXT_PUBLIC_TREASURY_WALLET`, fee/rake custody).
> - **Separated Tier-2 operational hot EOAs:** Scoped server-side signing keys with **zero** `onlyOwner` privileges.
> - **Ephemeral Tier-3 deployer keystore:** Constructor-only execution; zero retained post-deploy authority.
> - **Non-zero `MissionSystem.minReserve` floor:** Enforced on initialization and gated against `0` on mainnet.

---

## 1. Current Blast-Radius Audit

Verified across [CONTRACT_DEPLOYMENTS.md](file:///Users/mrongsubho/Documents/Termninal/ludo-base/docs/ops/CONTRACT_DEPLOYMENTS.md), [wrangler.jsonc](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc), and `contracts/src/*.sol`:

One EOA (`mydeployer`, `0xbcCa5DcBF293D98A627fD3814D5AE8249bB1DFaF`) currently holds incompatible admin, hot-signing, deployer, and treasury roles at the same time, and its private key is stored in live Worker secrets as `MISSION_OP_PRIVATE_KEY`:

| Contract | Ownership Model | Current `owner` | Current Hot Signer / Oracle | Current Fee / Surplus Sink |
|---|---|---|---|---|
| [MatchPool.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MatchPool.sol) | `Ownable2StepPausable` (v2) | `mydeployer` (`0xbcCa5…`) | `edgeSigner`: `0x77BCbB…` (`EDGE_SETTLE_PRIVATE_KEY`) | `owner` (`MEMO_FEE` line 711, `MEMO_BOND` line 837) |
| [ClaimHub.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/ClaimHub.sol) | `Ownable2StepPausable` (v2) | `mydeployer` (`0xbcCa5…`) | N/A | N/A |
| [ArenaVault.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/ArenaVault.sol) | `Ownable2StepPausable` (v2) | `mydeployer` (`0xbcCa5…`) | `settlementOracle`: `0xbcCa5…` (**overlaps `owner`**) | `protocolTreasury`: `0xbcCa5…` (`withdrawRake`) |
| [ClanClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/ClanClaim.sol) | `Ownable2StepPausable` (v2) | `mydeployer` (`0xbcCa5…`) | `settlementOracle`: `0xbcCa5…` (**overlaps `owner`**) | `protocolTreasury`: `0xbcCa5…` (`settleWar`) |
| [MissionSystem.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MissionSystem.sol) | `Ownable2StepPausable` (v2) | `mydeployer` (`0xbcCa5…`) | `progressOracle`: `0xCE2C06…` (`MISSION_PROGRESS_PRIVATE_KEY`) | `owner` (`withdrawSurplus`, **`minReserve = 0`**) |
| [MissionClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MissionClaim.sol) | **1-step `owner` (v1)** | `mydeployer` (`0xbcCa5…`) | `opKey`: `0xbcCa5…` (**overlaps `owner`**) | `owner` (`withdrawSurplus`) |
| [SeasonClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/SeasonClaim.sol) | **1-step `owner` (v1)** | `mydeployer` (`0xbcCa5…`) | `rootSetter`: `0xbcCa5…` | N/A |
| [LegacyClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/LegacyClaim.sol) | **1-step `owner` (v1)** | `mydeployer` (`0xbcCa5…`) | `snapshotSetter`: `0xbcCa5…` | N/A |

**Risk:** Any compromise of the Cloudflare Worker secret store (`MISSION_OP_PRIVATE_KEY`) yields immediate `onlyOwner` control across all 8 contracts—enabling oracle/signer hijacking, emergency unpause, draining `MissionSystem` to `0` (`minReserve == 0`), sweeping `ArenaVault.accruedRake`, and redirecting `protocolTreasury`.

---

## 2. Target Key & Multisig Topology

### Four Isolated Trust Tiers

| Role Tier | Identity / Mechanism | Signers & Custody | Onchain & Runtime Permissions | Hard Prohibitions |
|---|---|---|---|---|
| **Tier 1A: Governance** | **`GOVERNANCE_SAFE`** (`3-of-5` Safe multisig on Base) | 5 independent hardware wallets (Ledger / Trezor / GridPlus) across distinct operators/locations | • `owner` of all deployed contracts<br>• Sole caller of `pause()` / `unpause()`, `setEdgeSigner()`, `setSettlementOracle()`, `setProgressOracle()`, `setOpKey()`, `setProtocolTreasury()`, `setClaimHub()`, `setEntryTier()`, `setMinReserve()`, `registerMission()`, `withdrawSurplus()`, `withdrawRake()` | Never stored in `.env`, CI, or Cloudflare Worker secrets; never signs automated gameplay/voucher payloads |
| **Tier 1B: Treasury** | **`TREASURY_SAFE`** (`3-of-5` Safe multisig on Base, separate signer policy / address from Governance) | 5 independent hardware wallets (or treasury stewards) | • `ArenaVault.protocolTreasury`<br>• `ClanClaim.protocolTreasury`<br>• `NEXT_PUBLIC_TREASURY_WALLET` (marketplace / protocol recipient)<br>• Direct receiver of `MatchPool` rake/slashed bonds and `MissionSystem` surplus (see §3.1) | Holds **no** contract `owner`, `pause()`, or oracle privileges |
| **Tier 2A: Settle & Vault Hot Signer** | **`HOT_SETTLE_SIGNER`** (Dedicated EOA) | Worker encrypted secret `EDGE_SETTLE_PRIVATE_KEY` (and `SETTLEMENT_ORACLE_PRIVATE_KEY` if split further); capped gas float (≤ 0.05 ETH) | • `MatchPool.edgeSigner` (EIP-712 `LobbyTicket`, `ChipsSettle`, `ChipsMatchAbandon`)<br>• `ArenaVault.settlementOracle` (EIP-712 `VaultVoucher` + `accrueRake`)<br>• `ClanClaim.settlementOracle` (EIP-712 `ClaimVoucher` + `settleWar` / treasury ledger ops)<br>• `MissionClaim.opKey` (if v1 claim remains active) | **Zero** `onlyOwner` authority; cannot pause contracts, withdraw surplus/rake, or rotate signers |
| **Tier 2B: Mission Oracle Hot Relayer** | **`HOT_MISSION_ORACLE`** (Existing `0xCE2C06…` or rotated fresh EOA) | Worker encrypted secret `MISSION_PROGRESS_PRIVATE_KEY`; capped gas float (≤ 0.05 ETH) | • `MissionSystem.progressOracle` (`recordProgress`, `markCompleted`, EIP-712 `ProgressAttestation`) | **Zero** `onlyOwner` authority; cannot drain reserves or change `minReserve` |
| **Tier 3: Ephemeral Deployer** | **`mainnet-deployer`** (Fresh Foundry encrypted keystore) | Local hardware/encrypted keystore; funded solely with deploy gas ETH, swept cleanly to `TREASURY_SAFE` post-deploy | • Runs `forge script --broadcast --verify` constructors passing `owner_ = GOVERNANCE_SAFE` directly | Holds **zero** post-constructor privileges on any contract; deleted/archived immediately after Mainnet verification |

---

## 3. Code & Contract Hardening Tasks (Before Ceremony)

### 3.1 Solidity Hardening (Pre-Mainnet PR)
1. **Route `MatchPool` & `MissionSystem` funds directly to `TREASURY_SAFE`:**
   - Currently [MatchPool.sol:711,837](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MatchPool.sol#L711) transfers `MEMO_FEE` and slashed `MEMO_BOND` to `owner`, and [MissionSystem.sol:361](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MissionSystem.sol#L361) transfers `withdrawSurplus()` to `owner`.
   - Add an immutable/owner-settable `address public protocolTreasury;` (with `setProtocolTreasury(address)` `onlyOwner`, zero-address check, and event) initialized in constructor to `TREASURY_SAFE` on both `MatchPool.sol` and `MissionSystem.sol` so `GOVERNANCE_SAFE` never holds liquid protocol funds directly.
2. **Upgrade v1 Claim Contracts or Retire Legacy Paths:**
   - Migrate [SeasonClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/SeasonClaim.sol) and [LegacyClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/LegacyClaim.sol) to inherit [Ownable2StepPausable.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/lib/Ownable2StepPausable.sol).
   - For [MissionClaim.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MissionClaim.sol): either retire it completely on Mainnet (deploying only [MissionSystem.sol](file:///Users/mrongsubho/Documents/Termninal/ludo-base/contracts/src/MissionSystem.sol)) or upgrade it to `Ownable2StepPausable` as well.
3. **Require Non-Zero `MissionSystem.minReserve` Floor:**
   - In `contracts/script/InitMissionSystem.s.sol`: read `MIN_RESERVE_WEI` from env, call `setMinReserve(MIN_RESERVE_WEI)`, and revert on Mainnet (`block.chainid == 8453`) if `MIN_RESERVE_WEI == 0` (recommended Mainnet floor: `>= 25_000e18` CHIPS, or `>= 25%` of initial funded reserve / 2× weekly payout budget; Sepolia dry-run floor: `2_000e18` CHIPS out of the `9,890 CHIPS` funded balance).
   - Ensure `MissionSystem.sol` emits `ReservesLow(left, minReserve)` on payouts and blocks any `withdrawSurplus()` crossing `minReserve`.

### 3.2 Backend & Deploy Script Hardening
1. **Separate Backend Signing Env Vars (Eliminate `MISSION_OP_PRIVATE_KEY` Catch-All):**
   - Currently [lib/arenaVaultVoucher.ts:29-31](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/arenaVaultVoucher.ts#L29-L31), [lib/clan/clanClaimVoucher.ts:47-48](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/clan/clanClaimVoucher.ts#L47-L48), and [lib/clan/clanScorer.ts:172-173](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/clan/clanScorer.ts#L172-L173) read `process.env.MISSION_OP_PRIVATE_KEY || process.env.EDGE_SETTLE_PRIVATE_KEY`.
   - Standardize Vault/Clan settlement resolution to prefer `SETTLEMENT_ORACLE_PRIVATE_KEY || EDGE_SETTLE_PRIVATE_KEY` (stopping fallback to legacy `MISSION_OP_PRIVATE_KEY` once `EDGE_SETTLE_PRIVATE_KEY` / `SETTLEMENT_ORACLE_PRIVATE_KEY` are provisioned), so `mydeployer`'s key (`0xbcCa5…`) is completely absent from Worker runtime secrets.
2. **Harden [scripts/cf-secrets.mjs](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/cf-secrets.mjs):**
   - Replace the stale hardcoded contract addresses at lines 52–56 with dynamic RPC `viem` reads against deployed contracts configured in `.env.local` (`MatchPool.edgeSigner()`, `ArenaVault.settlementOracle()`, `ClanClaim.settlementOracle()`, `MissionSystem.progressOracle()`).
   - **Mandatory Anti-Owner Guard:** Fetch `owner()` and `protocolTreasury()` on every deployed contract; if any private key being uploaded to Cloudflare Workers derives to ANY `owner()` or `protocolTreasury()` address (or `NEXT_PUBLIC_TREASURY_WALLET`), **fail closed with exit code 1**.
3. **Add Foundry Pre-Broadcast Guardrails (`contracts/script/Deploy*.s.sol` + `scripts/deploy-guardrails.test.ts`):**
   - Enforce when `block.chainid == 8453` (and opt-in `STRICT_GOV_GUARD=1` for Sepolia dry-run):
     - `GAME_OWNER != address(0) && GAME_OWNER != msg.sender`
     - `GAME_OWNER.code.length > 0` (must be a Safe/contract, never an EOA)
     - `TREASURY_SAFE != address(0) && TREASURY_SAFE != GAME_OWNER && TREASURY_SAFE.code.length > 0`
     - `EDGE_SIGNER != GAME_OWNER && EDGE_SIGNER != TREASURY_SAFE && EDGE_SIGNER != msg.sender`
     - `SETTLEMENT_ORACLE != GAME_OWNER && SETTLEMENT_ORACLE != TREASURY_SAFE && SETTLEMENT_ORACLE != msg.sender`
     - `PROGRESS_ORACLE != GAME_OWNER && PROGRESS_ORACLE != TREASURY_SAFE && PROGRESS_ORACLE != msg.sender`

---

## 4. Phased Cutover Runbook

### Phase B1 — Base Sepolia (`84532`) Full Dress Rehearsal
1. **Create Test Safes & Hot EOAs on Sepolia:**
   - Deploy two 3-of-5 (or 2-of-3 team hardware wallet) Safes on Base Sepolia: `GOV_SAFE_SEPOLIA` and `TREASURY_SAFE_SEPOLIA`.
   - Generate fresh `HOT_SETTLE_SEPOLIA` (separate from `mydeployer`!) and fund with `0.02 Sepolia ETH`.
2. **Rotate Roles While `mydeployer` Still Owns Sepolia v2 Contracts:**
   - `ArenaVault.setSettlementOracle(HOT_SETTLE_SEPOLIA)` and `ArenaVault.setProtocolTreasury(TREASURY_SAFE_SEPOLIA)`
   - `ClanClaim.setSettlementOracle(HOT_SETTLE_SEPOLIA)` and `ClanClaim.setProtocolTreasury(TREASURY_SAFE_SEPOLIA)`
   - `MatchPool.setEdgeSigner(HOT_SETTLE_SEPOLIA)` (if unifying onto `HOT_SETTLE_SEPOLIA`)
   - `MissionSystem.setMinReserve(2000000000000000000000)` (`2,000 CHIPS` floor on the `9,890 CHIPS` funded pool)
   - Update `wrangler.jsonc` `NEXT_PUBLIC_TREASURY_WALLET` = `TREASURY_SAFE_SEPOLIA`.
3. **2-Step Ownership Handover (`mydeployer` → `GOV_SAFE_SEPOLIA`):**
   - From `mydeployer`: execute `transferOwnership(GOV_SAFE_SEPOLIA)` on `MatchPool`, `ClaimHub`, `ArenaVault`, `ClanClaim`, `MissionSystem`.
   - From `GOV_SAFE_SEPOLIA`: batch `acceptOwnership()` on all 5 contracts (collect 3-of-5 Safe signatures, execute).
   - Verify via `cast call`: `owner() == GOV_SAFE_SEPOLIA`, `pendingOwner() == 0x0`, and `mydeployer` is rejected (`OnlyOwner()`) on `pause()` / `withdrawSurplus()`.
4. **Update Worker Secrets & Run Live Rehearsal Drills:**
   - Run `node scripts/cf-secrets.mjs --wipe` removing `mydeployer`'s `MISSION_OP_PRIVATE_KEY` completely from Worker secrets.
   - Drill 1: Trigger `pause()` + `unpause()` on `ArenaVault` via `GOV_SAFE_SEPOLIA` Safe batch.
   - Drill 2: Rotate `settlementOracle` to a backup hot EOA and back via `GOV_SAFE_SEPOLIA`.
   - Drill 3: Verify `MissionSystem.withdrawSurplus(8000e18)` reverts with `ReserveFloor()`, while `withdrawSurplus(1000e18)` succeeds cleanly.
   - Drill 4: End-to-end paid match settle (`MatchPool`), vault claim (`ArenaVault`), war settle (`ClanClaim`), and mission progress/claim (`MissionSystem`) against staging.

### Phase B2 — Base Mainnet (`8453`) Launch Ceremony
1. **Provision Mainnet Custody & Hot Keys (Offline / Hardware):**
   - Deploy **Mainnet Governance Safe (`GOV_SAFE_8453`, 3-of-5)** and **Mainnet Treasury Safe (`TREASURY_SAFE_8453`, 3-of-5)** on Base Mainnet (`8453`); verify threshold, owners, and signer hardware readiness.
   - Import ephemeral deployer keystore (`cast wallet import mainnet-deployer --interactive`).
   - Generate `HOT_SETTLE_8453` and `HOT_MISSION_8453` EOAs; confirm pairwise distinct from `GOV_SAFE_8453`, `TREASURY_SAFE_8453`, and `mainnet-deployer`.
2. **Deploy & Verify Mainnet Contracts (`owner_ = GOV_SAFE_8453` in Constructor):**
   - Run Foundry deployments with `--verify` (Basescan + Sourcify), passing `GOV_SAFE_8453`, `TREASURY_SAFE_8453`, and `HOT_*_8453` directly as constructor args.
3. **Atomic Governance Safe Bootstrap Batch (`GOV_SAFE_8453` Transaction Builder):**
   - Batch in one 3-of-5 Safe transaction:
     - `MatchPool.setClaimHub(ClaimHub_8453)`
     - `MatchPool.setEntryTier(...)` for mainnet entry tiers
     - `MissionSystem.registerMission(...)` (all 23 missions) + `MissionSystem.setPeriodCeiling(...)` + `MissionSystem.setMinReserve(MIN_RESERVE_MAINNET)`
4. **Fund `MissionSystem` & Execute Automated Verification Script:**
   - Fund `MissionSystem` from `TREASURY_SAFE_8453` (Safe tx: `CHIPS.approve` + `MissionSystem.fund`).
   - Run new verification script `scripts/verify-governance.mjs --chain 8453` asserting:
     - Every contract has `owner() == GOV_SAFE_8453`, `owner.code.length > 0`, `pendingOwner() == address(0)`, `paused() == false`.
     - Every treasury pointer equals `TREASURY_SAFE_8453`.
     - Every hot signer (`edgeSigner`, `settlementOracle`, `progressOracle`) matches `HOT_*_8453` and is disjoint from `GOV_SAFE_8453`, `TREASURY_SAFE_8453`, and `mainnet-deployer`.
     - `MissionSystem.minReserve() >= MIN_RESERVE_MAINNET` and `CHIPS.balanceOf(MissionSystem) >= minReserve`.
5. **Provision Secrets, Decommission Deployer & Record Snapshot:**
   - Run `node scripts/cf-secrets.mjs --wipe` (anti-owner guard enforced).
   - Sweep dust ETH from `mainnet-deployer` to `TREASURY_SAFE_8453` and delete the ephemeral `mainnet-deployer` keystore.
   - Update [CONTRACT_DEPLOYMENTS.md](file:///Users/mrongsubho/Documents/Termninal/ludo-base/docs/ops/CONTRACT_DEPLOYMENTS.md), [wrangler.jsonc](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc), and [lib/chips.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/chips.ts) with Mainnet addresses (`NEXT_PUBLIC_CHAIN_ID=8453`).

---

## 5. Acceptance Criteria (Plan B Complete When)
- [ ] All Solidity contracts use `Ownable2StepPausable` and route rake/surplus exclusively to `TREASURY_SAFE` (or via explicit `protocolTreasury`).
- [ ] `GOVERNANCE_SAFE` (`3-of-5`) and `TREASURY_SAFE` (`3-of-5`) are verified contract accounts (`code.length > 0`) on Base Sepolia (dry-run) and Base Mainnet.
- [ ] Zero Cloudflare Worker secrets or `.env*` keys hold any contract `owner` or `TREASURY_SAFE` private key (`scripts/cf-secrets.mjs` anti-owner guard passes).
- [ ] `MissionSystem.minReserve` is non-zero (`>= 2_000e18` Sepolia / `>= 25_000e18` Mainnet) and surplus withdrawal reverts below the floor.
- [ ] `forge test --root contracts`, `scripts/deploy-guardrails.test.ts`, and `scripts/verify-governance.mjs` pass cleanly.
