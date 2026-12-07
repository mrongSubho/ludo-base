// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChips} from "./interfaces/IChips.sol";
import {ECDSA} from "./lib/ECDSA.sol";
import {EIP712} from "./lib/EIP712.sol";
import {ReentrancyGuard} from "./lib/ReentrancyGuard.sol";
import {Ownable2StepPausable} from "./lib/Ownable2StepPausable.sol";

/// @title ArenaVault
/// @notice Non-custodial reusable match vault + EIP-712 pull claims for Quick Match & TeamUp wagers.
/// @dev Hardened (H4): 2-step ownership, emergency pause, explicit `accruedRake` ledger capped at
///      `MAX_RAKE_BPS` of cumulative deposits, and `onlyOwner` rake withdrawals.
contract ArenaVault is Ownable2StepPausable, ReentrancyGuard {
    using ECDSA for bytes32;

    error OnlyOracle();
    error BadParam();
    error Expired();
    error AlreadyClaimed();
    error AlreadyRecorded();
    error Unauthorized();
    error ArrayLengthMismatch();
    error RakeCapExceeded();
    error InsufficientAccruedRake();
    error InsufficientBalance();

    bytes32 public constant VAULT_CLAIM_TYPEHASH = keccak256(
        "VaultVoucher(bytes32 claimId,address recipient,uint256 amount,uint8 claimType,uint256 nonce,uint64 deadline)"
    );
    uint256 public constant MAX_RAKE_BPS = 1000; // 10% cumulative cap on totalVaultDeposits

    enum ClaimType {
        MatchPrize,
        VaultWithdraw,
        MatchRefund
    }

    struct VaultVoucher {
        bytes32 claimId;
        address recipient;
        uint256 amount;
        uint8 claimType;
        uint256 nonce;
        uint64 deadline;
    }

    IChips public immutable chips;
    address public settlementOracle;
    address public protocolTreasury;

    mapping(address => uint256) public totalDeposited;
    mapping(bytes32 => bool) public claimExecuted;
    mapping(bytes32 => bool) public matchRakeRecorded;

    uint256 public totalVaultDeposits;
    uint256 public totalVaultClaimed;
    uint256 public accruedRake;
    uint256 public totalRakeWithdrawn;

    event OracleUpdated(address indexed newOracle);
    event ProtocolTreasuryUpdated(address indexed newTreasury);
    event VaultDeposited(address indexed player, uint256 amount);
    event VaultClaimed(bytes32 indexed claimId, address indexed recipient, uint256 amount, uint8 claimType);
    event RakeAccrued(bytes32 indexed matchId, uint256 amount, uint256 newAccruedRake);
    event ProtocolRakeWithdrawn(address indexed treasury, uint256 amount);

    modifier onlyOracleOrOwner() {
        if (msg.sender != settlementOracle && msg.sender != owner) revert OnlyOracle();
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

    /// @notice Top up the caller's reusable Arena Match Vault (whole CHIPS only to prevent truncation).
    function depositVault(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0 || amount % 1e18 != 0) revert BadParam();
        totalDeposited[msg.sender] += amount;
        totalVaultDeposits += amount;

        bool success = chips.transferFrom(msg.sender, address(this), amount);
        if (!success) revert BadParam();

        emit VaultDeposited(msg.sender, amount);
    }

    /// @notice Record protocol rake earned from a settled match (bounded by MAX_RAKE_BPS & live balance).
    function accrueRake(bytes32 matchId, uint256 amount) external onlyOracleOrOwner whenNotPaused {
        if (matchId == bytes32(0) || amount == 0) revert BadParam();
        if (matchRakeRecorded[matchId]) revert AlreadyRecorded();

        uint256 bal = chips.balanceOf(address(this));
        uint256 maxAllowedTotalRake = (totalVaultDeposits * MAX_RAKE_BPS) / 10_000;
        if (totalRakeWithdrawn + accruedRake + amount > maxAllowedTotalRake) revert RakeCapExceeded();
        if (accruedRake + amount > bal) revert InsufficientBalance();

        matchRakeRecorded[matchId] = true;
        accruedRake += amount;
        emit RakeAccrued(matchId, amount, accruedRake);
    }

    /// @notice Pull-claim an individual match prize, match refund, or vault withdrawal voucher.
    /// @dev Intentionally remains callable while paused so users can always withdraw funds in an emergency.
    function claimReward(VaultVoucher calldata voucher, bytes calldata signature) external nonReentrant {
        _executeClaim(voucher, signature);
    }

    /// @notice Batch pull-claim multiple match prizes / withdrawals in a single transaction.
    function claimBatch(VaultVoucher[] calldata vouchers, bytes[] calldata signatures) external nonReentrant {
        if (vouchers.length != signatures.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < vouchers.length; i++) {
            _executeClaim(vouchers[i], signatures[i]);
        }
    }

    /// @notice Sweep accrued protocol rake to the protocol treasury (owner-only, bounded by accruedRake).
    function withdrawRake(uint256 amount) external onlyOwner whenNotPaused nonReentrant {
        if (amount == 0) revert BadParam();
        if (amount > accruedRake) revert InsufficientAccruedRake();
        if (chips.balanceOf(address(this)) < amount) revert InsufficientBalance();

        accruedRake -= amount;
        totalRakeWithdrawn += amount;

        bool success = chips.transfer(protocolTreasury, amount);
        if (!success) revert BadParam();
        emit ProtocolRakeWithdrawn(protocolTreasury, amount);
    }

    function _executeClaim(VaultVoucher calldata voucher, bytes calldata signature) internal {
        if (block.timestamp > voucher.deadline) revert Expired();
        if (claimExecuted[voucher.claimId]) revert AlreadyClaimed();
        if (msg.sender != voucher.recipient) revert Unauthorized();
        if (voucher.amount == 0 || voucher.claimType > uint8(ClaimType.MatchRefund)) revert BadParam();

        // Solvency isolation: player claims can never eat into accrued protocol rake.
        uint256 bal = chips.balanceOf(address(this));
        if (bal < accruedRake || bal - accruedRake < voucher.amount) revert InsufficientBalance();

        bytes32 structHash = keccak256(
            abi.encode(
                VAULT_CLAIM_TYPEHASH,
                voucher.claimId,
                voucher.recipient,
                voucher.amount,
                voucher.claimType,
                voucher.nonce,
                voucher.deadline
            )
        );

        bytes32 domainSeparator = EIP712.domainHash("ArenaVault", address(this));
        bytes32 digest = EIP712.digest(domainSeparator, structHash);
        address recoveredSigner = digest.recover(signature);

        if (recoveredSigner != settlementOracle) revert Unauthorized();

        claimExecuted[voucher.claimId] = true;
        totalVaultClaimed += voucher.amount;

        bool success = chips.transfer(voucher.recipient, voucher.amount);
        if (!success) revert BadParam();

        emit VaultClaimed(voucher.claimId, voucher.recipient, voucher.amount, voucher.claimType);
    }
}
