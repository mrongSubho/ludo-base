// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChips} from "./interfaces/IChips.sol";
import {ECDSA} from "./lib/ECDSA.sol";
import {EIP712} from "./lib/EIP712.sol";
import {ReentrancyGuard} from "./lib/ReentrancyGuard.sol";
import {Ownable2StepPausable} from "./lib/Ownable2StepPausable.sol";

/// @title ClanClaim
/// @notice Non-custodial war escrow, Clan Treasury sub-ledger, and pull-based reward claims for Ludo Base Clans.
/// @dev Hardened (H4): 2-step ownership, emergency pause, and isolated reserve ledgers so war escrow,
///      clan treasuries, settled war payouts, and vault reserves can never cross-drain each other.
contract ClanClaim is Ownable2StepPausable, ReentrancyGuard {
    using ECDSA for bytes32;

    error OnlyOracle();
    error BadParam();
    error Expired();
    error AlreadyClaimed();
    error AlreadySettled();
    error WarNotSettled();
    error Unauthorized();
    error InsufficientTreasury();
    error InsufficientEscrow();
    error InsufficientReserve();
    error InsufficientClaimPool();
    error ArrayLengthMismatch();

    bytes32 public constant CLAIM_TYPEHASH = keccak256(
        "ClaimVoucher(bytes32 claimId,bytes32 clanId,address recipient,uint256 amount,uint8 claimType,uint256 nonce,uint64 deadline)"
    );
    uint256 public constant MAX_WAR_RAKE_BPS = 1000; // 10% hard cap on war escrow rake

    enum ClaimType {
        WarPrincipal,
        WarProfitMerit,
        WarGovShare,
        WarRefund,
        WeeklyVault,
        TreasuryGrant
    }

    struct ClaimVoucher {
        bytes32 claimId;
        bytes32 clanId;
        address recipient;
        uint256 amount;
        uint8 claimType;
        uint256 nonce;
        uint64 deadline;
    }

    IChips public immutable chips;
    address public settlementOracle;
    address public protocolTreasury;

    // Clan Treasury sub-ledger: clanId => balance
    mapping(bytes32 => uint256) public clanTreasuryBalance;

    // War Escrow tracking: warId => total locked stake
    mapping(bytes32 => uint256) public warEscrowBalance;
    mapping(bytes32 => bool) public warSettled;

    // Isolated global solvency buckets
    uint256 public totalActiveWarEscrow;
    uint256 public totalClanTreasury;
    uint256 public totalSettledWarClaimPool;
    uint256 public vaultReserveBalance;

    // Replay protection for pull claims: claimId => executed
    mapping(bytes32 => bool) public claimExecuted;

    event OracleUpdated(address indexed newOracle);
    event ProtocolTreasuryUpdated(address indexed newTreasury);
    event WarStakeDeposited(bytes32 indexed warId, bytes32 indexed clanId, address indexed contributor, uint256 amount);
    event WarStakeDepositedFromTreasury(bytes32 indexed warId, bytes32 indexed clanId, uint256 amount);
    event WarSettled(bytes32 indexed warId, bytes32 indexed winningClanId, uint256 netPot, uint256 protocolRake);
    event ClanTreasuryFunded(bytes32 indexed clanId, address indexed contributor, uint256 amount);
    event ClanTreasuryCredited(bytes32 indexed clanId, uint256 amount, bytes32 reason);
    event ClanTreasuryDebited(bytes32 indexed clanId, address indexed recipient, uint256 amount, bytes32 reason);
    event VaultReserveFunded(address indexed funder, uint256 amount);
    event RewardClaimed(bytes32 indexed claimId, bytes32 indexed clanId, address indexed recipient, uint256 amount, uint8 claimType);

    modifier onlyOracle() {
        if (msg.sender != settlementOracle) revert OnlyOracle();
        _;
    }

    constructor(
        IChips chips_,
        address owner_,
        address settlementOracle_,
        address protocolTreasury_
    ) Ownable2StepPausable(owner_) {
        if (
            address(chips_) == address(0) ||
            settlementOracle_ == address(0) ||
            protocolTreasury_ == address(0)
        ) revert BadParam();

        chips = chips_;
        settlementOracle = settlementOracle_;
        protocolTreasury = protocolTreasury_;
    }

    // ── Admin Functions ────────────────────────────────────────────────────────

    function setSettlementOracle(address newOracle) external onlyOwner {
        if (newOracle == address(0)) revert BadParam();
        settlementOracle = newOracle;
        emit OracleUpdated(newOracle);
    }

    function setProtocolTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert BadParam();
        protocolTreasury = newTreasury;
        emit ProtocolTreasuryUpdated(newTreasury);
    }

    // ── Non-Custodial War Escrow ───────────────────────────────────────────────

    /// @notice Lock an individual player or officer's war fee stake into the contract.
    function depositWarStake(bytes32 warId, bytes32 clanId, uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0 || warSettled[warId]) revert BadParam();
        warEscrowBalance[warId] += amount;
        totalActiveWarEscrow += amount;

        bool success = chips.transferFrom(msg.sender, address(this), amount);
        if (!success) revert BadParam();

        emit WarStakeDeposited(warId, clanId, msg.sender, amount);
    }

    /// @notice Lock a portion of a war stake directly from the Clan's on-chain treasury balance.
    function depositWarStakeFromTreasury(bytes32 warId, bytes32 clanId, uint256 amount) external onlyOracle whenNotPaused {
        if (amount == 0 || warSettled[warId]) revert BadParam();
        if (clanTreasuryBalance[clanId] < amount) revert InsufficientTreasury();

        clanTreasuryBalance[clanId] -= amount;
        totalClanTreasury -= amount;
        warEscrowBalance[warId] += amount;
        totalActiveWarEscrow += amount;

        emit WarStakeDepositedFromTreasury(warId, clanId, amount);
    }

    /// @notice Settle a war on-chain: transfers the protocol rake, credits winning clan treasury,
    ///         and moves the remainder into the isolated settled-war claim pool.
    function settleWar(
        bytes32 warId,
        bytes32 winningClanId,
        uint256 protocolRake,
        uint256 winningClanTreasuryCut
    ) external onlyOracle whenNotPaused nonReentrant {
        if (warSettled[warId]) revert AlreadySettled();
        uint256 totalEscrow = warEscrowBalance[warId];
        if (protocolRake > (totalEscrow * MAX_WAR_RAKE_BPS) / 10_000) revert BadParam();
        if (totalEscrow < protocolRake + winningClanTreasuryCut) revert InsufficientEscrow();

        warSettled[warId] = true;
        warEscrowBalance[warId] = 0;
        totalActiveWarEscrow -= totalEscrow;

        if (protocolRake > 0) {
            bool rakeSuccess = chips.transfer(protocolTreasury, protocolRake);
            if (!rakeSuccess) revert BadParam();
        }

        if (winningClanTreasuryCut > 0) {
            clanTreasuryBalance[winningClanId] += winningClanTreasuryCut;
            totalClanTreasury += winningClanTreasuryCut;
            emit ClanTreasuryCredited(winningClanId, winningClanTreasuryCut, keccak256("war_profit_cut"));
        }

        uint256 claimablePot = totalEscrow - protocolRake - winningClanTreasuryCut;
        totalSettledWarClaimPool += claimablePot;

        uint256 netPot = totalEscrow - protocolRake;
        emit WarSettled(warId, winningClanId, netPot, protocolRake);
    }

    // ── Clan Treasury Operations ───────────────────────────────────────────────

    /// @notice Anyone (e.g. clan members) can voluntarily fund their clan's treasury.
    function fundTreasury(bytes32 clanId, uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) revert BadParam();
        clanTreasuryBalance[clanId] += amount;
        totalClanTreasury += amount;

        bool success = chips.transferFrom(msg.sender, address(this), amount);
        if (!success) revert BadParam();

        emit ClanTreasuryFunded(clanId, msg.sender, amount);
    }

    /// @notice Oracle credits treasury strictly backed by `vaultReserveBalance` (never unbacked).
    function creditTreasury(bytes32 clanId, uint256 amount, bytes32 reason) external onlyOracle whenNotPaused {
        if (amount == 0) revert BadParam();
        if (vaultReserveBalance < amount) revert InsufficientReserve();
        vaultReserveBalance -= amount;
        clanTreasuryBalance[clanId] += amount;
        totalClanTreasury += amount;
        emit ClanTreasuryCredited(clanId, amount, reason);
    }

    /// @notice Oracle debits treasury for member grants, rename fees, or tag upgrades.
    function debitTreasury(bytes32 clanId, uint256 amount, address recipient, bytes32 reason) external onlyOracle whenNotPaused nonReentrant {
        if (amount == 0 || recipient == address(0)) revert BadParam();
        if (clanTreasuryBalance[clanId] < amount) revert InsufficientTreasury();

        clanTreasuryBalance[clanId] -= amount;
        totalClanTreasury -= amount;

        bool success = chips.transfer(recipient, amount);
        if (!success) revert BadParam();

        emit ClanTreasuryDebited(clanId, recipient, amount, reason);
    }

    /// @notice Fund vault reward reserve from Playing Rewards / Protocol emissions.
    function fundVaultReserve(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) revert BadParam();
        vaultReserveBalance += amount;

        bool success = chips.transferFrom(msg.sender, address(this), amount);
        if (!success) revert BadParam();

        emit VaultReserveFunded(msg.sender, amount);
    }

    /// @notice Recover unused protocol vault reserve without touching war escrow or clan treasuries.
    function withdrawUnusedVaultReserve(uint256 amount, address to) external onlyOwner nonReentrant {
        if (amount == 0 || to == address(0)) revert BadParam();
        if (vaultReserveBalance < amount) revert InsufficientReserve();
        vaultReserveBalance -= amount;
        bool success = chips.transfer(to, amount);
        if (!success) revert BadParam();
    }

    // ── Pull-Based Claims (100% User Gas — D16) ────────────────────────────────

    /// @notice Claim an individual reward, principal return, or refund voucher.
    function claimReward(ClaimVoucher calldata voucher, bytes calldata signature) external nonReentrant {
        _executeClaim(voucher, signature);
    }

    /// @notice Batch claim multiple rewards/refunds in a single gas-efficient transaction.
    function claimBatch(ClaimVoucher[] calldata vouchers, bytes[] calldata signatures) external nonReentrant {
        if (vouchers.length != signatures.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < vouchers.length; i++) {
            _executeClaim(vouchers[i], signatures[i]);
        }
    }

    function _executeClaim(ClaimVoucher calldata voucher, bytes calldata signature) internal {
        if (block.timestamp > voucher.deadline) revert Expired();
        if (claimExecuted[voucher.claimId]) revert AlreadyClaimed();
        if (msg.sender != voucher.recipient) revert Unauthorized();
        if (voucher.amount == 0) revert BadParam();
        if (voucher.claimType > uint8(ClaimType.TreasuryGrant)) revert BadParam();

        bytes32 structHash = keccak256(
            abi.encode(
                CLAIM_TYPEHASH,
                voucher.claimId,
                voucher.clanId,
                voucher.recipient,
                voucher.amount,
                voucher.claimType,
                voucher.nonce,
                voucher.deadline
            )
        );

        bytes32 domainSeparator = EIP712.domainHash("ClanClaim", address(this));
        bytes32 digest = EIP712.digest(domainSeparator, structHash);
        address recoveredSigner = digest.recover(signature);

        if (recoveredSigner != settlementOracle) revert Unauthorized();

        // Enforce strict per-bucket reserve isolation before transfer
        if (voucher.claimType == uint8(ClaimType.WeeklyVault)) {
            if (vaultReserveBalance < voucher.amount) revert InsufficientReserve();
            vaultReserveBalance -= voucher.amount;
        } else if (voucher.claimType == uint8(ClaimType.TreasuryGrant)) {
            if (clanTreasuryBalance[voucher.clanId] < voucher.amount) revert InsufficientTreasury();
            clanTreasuryBalance[voucher.clanId] -= voucher.amount;
            totalClanTreasury -= voucher.amount;
        } else {
            if (totalSettledWarClaimPool < voucher.amount) revert InsufficientClaimPool();
            totalSettledWarClaimPool -= voucher.amount;
        }

        claimExecuted[voucher.claimId] = true;

        bool success = chips.transfer(voucher.recipient, voucher.amount);
        if (!success) revert BadParam();

        emit RewardClaimed(voucher.claimId, voucher.clanId, voucher.recipient, voucher.amount, voucher.claimType);
    }
}
