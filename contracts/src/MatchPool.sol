// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IChips} from "./interfaces/IChips.sol";
import {IERC1271} from "./interfaces/IERC1271.sol";
import {ECDSA} from "./lib/ECDSA.sol";
import {EIP712} from "./lib/EIP712.sol";
import {ReentrancyGuard} from "./lib/ReentrancyGuard.sol";
import {Ownable2StepPausable} from "./lib/Ownable2StepPausable.sol";

/// @title MatchPool
/// @notice Visible on-chain pots for paid Ludo Base matches (CHIPS_PLANNING v4.3 + Wave 3 Security Hardening).
contract MatchPool is Ownable2StepPausable, ReentrancyGuard {
    enum Status {
        Open,
        Funded,
        Locked,
        Settled,
        Cancelled,
        Expired
    }

    enum PoolKind {
        Match,
        Predict
    }

    enum AbandonReason {
        AfkDisconnect,
        HostWithheld
    }

    enum PoolShape {
        OneVsOne,
        TwoVsTwo,
        FourPlayer
    }

    struct LobbyTicket {
        bytes32 poolId;
        bytes32 roomCode;
        bytes32 matchId;
        address host;
        bytes32 seatsHash;
        uint8 gameMode;
        uint8 shape;
        uint8 maxSeats;
        uint8 poolKind;
        uint128 entryFee;
        uint128 protocolBps;
        uint128 burnBps;
        uint64 lobbyTtl;
        uint64 issuedAt;
    }

    struct PoolConfig {
        bytes32 poolId;
        bytes32 roomCode;
        bytes32 matchId;
        address host;
        bytes32 seatsHash;
        uint8 gameMode;
        uint8 shape;
        uint8 maxSeats;
        uint8 poolKind;
        uint128 entryFee;
        uint128 protocolBps;
        uint128 burnBps;
        uint64 lobbyTtl;
        uint64 windowClosedAt;
        bytes32 parentPoolId;
        uint64 ticketIssuedAt;
    }

    struct Pool {
        bytes32 poolId;
        uint8 gameMode;
        uint8 shape;
        uint8 poolKind;
        uint8 maxSeats;
        uint8 filledSeats;
        Status status;
        address authority;
        bytes32 ticketHash;
        uint128 entryFee;
        uint128 gross;
        uint128 protocolBps;
        uint128 burnBps;
        uint128 prizeFund;
        uint128 protocolAmount;
        uint128 burnAmount;
        uint128 hostBond;
        bytes32 resultHash;
        uint64 createdAt;
        uint64 expiresAt;
        uint64 lockedAt;
        uint64 settleBy;
        uint64 pauseDelta;
        uint64 refundGrace;
        uint64 settledAt;
        uint64 claimUnlockAt;
        uint64 windowClosedAt;
        bytes32 parentPoolId;
        uint256 settleNonce;
        bool bondSlashed;
    }

    struct Payout {
        address addr;
        uint256 amount;
    }

    bytes32 public constant LOBBY_TYPEHASH = keccak256(
        "LobbyTicket(bytes32 poolId,bytes32 roomCode,bytes32 matchId,address host,bytes32 seatsHash,uint8 gameMode,uint8 shape,uint8 maxSeats,uint8 poolKind,uint128 entryFee,uint128 protocolBps,uint128 burnBps,uint64 lobbyTtl,uint64 issuedAt)"
    );
    bytes32 public constant SETTLE_TYPEHASH = keccak256(
        "ChipsMatchSettle(bytes32 poolId,bytes32 planHash,uint256 nonce,uint64 deadline,address authority)"
    );
    bytes32 public constant ABANDON_TYPEHASH = keccak256(
        "ChipsMatchAbandon(bytes32 poolId,address accusedSeat,uint8 reason,uint64 seqAtDisconnect,uint8 afkStrikes,uint64 deadline)"
    );

    uint8 public constant AFK_STRIKES_REQUIRED = 3;

    bytes32 public constant MEMO_FEE = keccak256("match:fee");
    bytes32 public constant MEMO_BURN = keccak256("match:burn");
    bytes32 public constant MEMO_PRIZE = keccak256("match:prize");
    bytes32 public constant MEMO_ABANDON = keccak256("match:abandon");
    bytes32 public constant MEMO_BOND = keccak256("match:bond");

    uint256 public constant MAX_PROTOCOL_BPS = 500;
    uint256 public constant MAX_BURN_BPS = 200;
    uint256 public constant DEFAULT_REFUND_GRACE = 180;
    uint256 public constant MAX_PREDICT_CUTOFF_EXTRA = 10 minutes;
    uint256 public constant BOND_BPS_OF_PRIZE = 200;
    uint256 public constant BOND_BPS_OF_GROSS = 100;
    uint64 public constant MIN_LOBBY_TTL = 10 minutes;
    uint64 public constant DEFAULT_LOBBY_TTL = 30 minutes;
    uint64 public constant MAX_LOBBY_TTL = 24 hours;

    IChips public immutable chips;
    address public edgeSigner;
    address public claimHub;

    mapping(uint256 => bool) public entryTierAllowed;
    mapping(bytes32 => Pool) internal _pools;
    mapping(bytes32 => address[]) private _seats;
    mapping(bytes32 => uint8[]) private _seatColors;
    mapping(bytes32 => mapping(address => uint256)) public seatIndex;
    mapping(bytes32 => mapping(address => uint256)) public credit;
    mapping(bytes32 => mapping(address => bool)) public creditedJoin;
    mapping(bytes32 => mapping(address => bool)) public claimed;
    mapping(bytes32 => bool) public usedTickets;
    mapping(bytes32 => bool) public usedAbandonDigest;

    uint256 public cumulativeBurned;
    uint256 public cumulativeFees;

    event PoolCreated(
        bytes32 indexed poolId, address indexed authority, uint128 entryFee, uint8 maxSeats
    );
    event PoolJoined(
        bytes32 indexed poolId, address indexed player, uint8 seatIndex, uint128 entryFee
    );
    event PoolLocked(bytes32 indexed poolId, uint128 hostBond);
    event PoolSettled(bytes32 indexed poolId, uint8 mode, bytes32 resultHash, uint256 prizeFund);
    event PoolCancelled(bytes32 indexed poolId, string reason, bool bondSlashed);
    event PoolExpired(bytes32 indexed poolId);
    event PrizeClaimed(bytes32 indexed poolId, address indexed player, uint256 amount);
    event RefundClaimed(bytes32 indexed poolId, address indexed player, uint256 amount);
    event AbandonResolved(
        bytes32 indexed poolId, address indexed accusedSeat, bool dual, uint256 burned
    );
    event BondSlashed(bytes32 indexed poolId, uint256 amount);
    event EdgeSignerUpdated(address edgeSigner);
    event ClaimHubUpdated(address claimHub);
    event EntryTierSet(uint256 entryFee, bool allowed);

    error OnlyHost();
    error OnlyClaimHub();
    error InvalidParam();
    error BadStatus();
    error NotSeated();
    error AlreadyJoined();
    error AlreadyAbandoned();
    error AbandonAlreadyUsed();
    error BadTicket();
    error BadFeeTier();
    error BadSignature();
    error BadDeadline();
    error TooEarly();
    error TooLate();
    error NotSettled();
    error NothingToClaim();
    error AlreadyClaimed();
    error SeatSquat();
    error TeamPairing();
    error SumMismatch();
    error NotTeammates();
    error InsufficientStrikes();
    error DeadlineAfterWindow();
    error TransferFailed();
    error BurnFailed();
    error DisputeLocked();
    error NoBond();
    error PredictCutoff();

    constructor(IChips chips_, address edgeSigner_, address owner_) Ownable2StepPausable(owner_) {
        if (address(chips_) == address(0) || edgeSigner_ == address(0)) {
            revert InvalidParam();
        }
        chips = chips_;
        edgeSigner = edgeSigner_;
        entryTierAllowed[1_000e18] = true;
        entryTierAllowed[10_000e18] = true;
    }

    function setEdgeSigner(address edgeSigner_) external onlyOwner {
        if (edgeSigner_ == address(0)) revert InvalidParam();
        edgeSigner = edgeSigner_;
        emit EdgeSignerUpdated(edgeSigner_);
    }

    function setClaimHub(address claimHub_) external onlyOwner {
        claimHub = claimHub_;
        emit ClaimHubUpdated(claimHub_);
    }

    function setEntryTier(uint256 entryFee, bool allowed) external onlyOwner {
        if (entryFee == 0) revert InvalidParam();
        entryTierAllowed[entryFee] = allowed;
        emit EntryTierSet(entryFee, allowed);
    }

    function addPauseDelta(bytes32 poolId, uint64 deltaSec) external onlyOwner {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Locked) revert BadStatus();
        if (deltaSec == 0) revert InvalidParam();
        p.pauseDelta += deltaSec;
    }

    function seatsOf(bytes32 poolId) external view returns (address[] memory) {
        return _seats[poolId];
    }

    function seatColorsOf(bytes32 poolId) external view returns (uint8[] memory) {
        return _seatColors[poolId];
    }

    function effectiveSettleBy(bytes32 poolId) public view returns (uint64) {
        Pool storage p = _pools[poolId];
        return p.settleBy + p.pauseDelta;
    }

    function burnRatioInputs() external view returns (uint256 burned, uint256 fees) {
        return (cumulativeBurned, cumulativeFees);
    }

    function getPoolSummary(bytes32 poolId)
        external
        view
        returns (
            uint8 status,
            uint8 maxSeats,
            uint8 filledSeats,
            uint8 shape,
            address authority,
            uint128 entryFee,
            uint128 gross,
            uint128 prizeFund,
            uint128 hostBond,
            uint64 settleBy,
            uint64 claimUnlockAt,
            uint256 settleNonce
        )
    {
        Pool storage p = _pools[poolId];
        return (
            uint8(p.status),
            p.maxSeats,
            p.filledSeats,
            p.shape,
            p.authority,
            p.entryFee,
            p.gross,
            p.prizeFund,
            p.hostBond,
            p.settleBy + p.pauseDelta,
            p.claimUnlockAt,
            p.settleNonce
        );
    }

    /// @notice Atomically open and bind a pool using an Edge-signed LobbyTicket (H2).
    function createPool(
        PoolConfig calldata a,
        address[] calldata seatWallets,
        uint8[] calldata seatColors,
        bytes calldata edgeTicketSig
    ) external whenNotPaused {
        _openPoolShell(a);
        _bindPoolSeats(a, seatWallets, seatColors, edgeTicketSig);
    }

    function _openPoolShell(PoolConfig calldata a) internal {
        bytes32 poolId = a.poolId;
        if (_pools[poolId].createdAt != 0) revert BadStatus();
        if (a.maxSeats != 2 && a.maxSeats != 4) revert InvalidParam();
        if (a.gameMode > 4) revert InvalidParam();
        _requireShapeSeats(a.shape, a.maxSeats);
        if (a.poolKind == uint8(PoolKind.Match) && a.entryFee == 0) revert InvalidParam();
        if (a.poolKind == uint8(PoolKind.Predict) && a.parentPoolId == bytes32(0)) {
            revert InvalidParam();
        }
        if (a.entryFee != 0 && !entryTierAllowed[a.entryFee]) revert BadFeeTier();
        if (a.protocolBps > MAX_PROTOCOL_BPS || a.burnBps > MAX_BURN_BPS) revert InvalidParam();
        if (a.host == address(0)) revert BadTicket();

        uint64 ttl = a.lobbyTtl == 0 ? DEFAULT_LOBBY_TTL : a.lobbyTtl;
        if (ttl < MIN_LOBBY_TTL || ttl > MAX_LOBBY_TTL) revert InvalidParam();

        Pool storage p = _pools[poolId];
        p.poolId = poolId;
        p.gameMode = a.gameMode;
        p.shape = a.shape;
        p.poolKind = a.poolKind;
        p.maxSeats = a.maxSeats;
        p.status = Status.Open;
        p.authority = a.host;
        p.entryFee = a.entryFee;
        p.protocolBps = a.protocolBps;
        p.burnBps = a.burnBps;
        p.createdAt = uint64(block.timestamp);
        p.expiresAt = uint64(block.timestamp) + ttl;
        p.refundGrace = uint64(DEFAULT_REFUND_GRACE);
        p.windowClosedAt = a.windowClosedAt;
        p.parentPoolId = a.parentPoolId;
        p.settleNonce = 1;
    }

    function _bindPoolSeats(
        PoolConfig calldata a,
        address[] calldata seatWallets,
        uint8[] calldata seatColors,
        bytes calldata edgeTicketSig
    ) internal {
        bytes32 poolId = a.poolId;
        Pool storage p = _pools[poolId];
        if (p.createdAt == 0 || p.status != Status.Open) revert BadStatus();
        if (_seats[poolId].length != 0) revert BadStatus();
        if (seatWallets.length != p.maxSeats || seatColors.length != p.maxSeats) {
            revert InvalidParam();
        }

        bytes32 seatsHash = keccak256(abi.encode(seatWallets, seatColors));
        if (a.seatsHash != seatsHash) revert BadTicket();

        LobbyTicket memory t = LobbyTicket({
            poolId: a.poolId,
            roomCode: a.roomCode,
            matchId: a.matchId,
            host: a.host,
            seatsHash: a.seatsHash,
            gameMode: a.gameMode,
            shape: a.shape,
            maxSeats: a.maxSeats,
            poolKind: a.poolKind,
            entryFee: a.entryFee,
            protocolBps: a.protocolBps,
            burnBps: a.burnBps,
            lobbyTtl: a.lobbyTtl,
            issuedAt: a.ticketIssuedAt
        });
        bytes32 th = lobbyTicketHash(t);
        if (usedTickets[th]) revert BadTicket();
        if (_recover(th, edgeTicketSig) != edgeSigner) revert BadTicket();
        usedTickets[th] = true;
        p.ticketHash = th;

        if (p.poolKind == uint8(PoolKind.Predict)) {
            Pool storage parent = _pools[p.parentPoolId];
            if (parent.createdAt == 0) revert InvalidParam();
            uint64 bound = parent.lockedAt != 0
                ? parent.lockedAt + uint64(MAX_PREDICT_CUTOFF_EXTRA)
                : parent.createdAt + 1 hours;
            if (p.windowClosedAt == 0 || p.windowClosedAt > bound) revert PredictCutoff();
        }

        for (uint256 i = 0; i < seatWallets.length; i++) {
            if (seatWallets[i] == address(0)) revert InvalidParam();
            if (seatColors[i] < 1 || seatColors[i] > 4) revert InvalidParam();
            for (uint256 j = i + 1; j < seatWallets.length; j++) {
                if (seatWallets[i] == seatWallets[j]) revert InvalidParam();
            }
        }
        _seats[poolId] = seatWallets;
        _seatColors[poolId] = seatColors;

        emit PoolCreated(poolId, p.authority, p.entryFee, p.maxSeats);
    }

    function joinPool(bytes32 poolId) external whenNotPaused nonReentrant {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Open) revert BadStatus();
        if (_seats[poolId].length == 0) revert BadStatus();
        if (p.poolKind == uint8(PoolKind.Predict) && block.timestamp > p.windowClosedAt) {
            revert PredictCutoff();
        }

        address[] storage seats = _seats[poolId];
        uint256 idx = type(uint256).max;
        for (uint256 i = 0; i < seats.length; i++) {
            if (seats[i] == msg.sender) {
                idx = i;
                break;
            }
        }
        if (idx == type(uint256).max) revert SeatSquat();
        if (seatIndex[poolId][msg.sender] != 0) revert AlreadyJoined();

        uint128 fee = p.entryFee;
        if (fee != 0) {
            bool ok = chips.transferFrom(msg.sender, address(this), fee);
            if (!ok) revert InvalidParam();
            p.gross += fee;
            creditedJoin[poolId][msg.sender] = true;
        }

        p.filledSeats += 1;
        seatIndex[poolId][msg.sender] = idx + 1;
        if (p.filledSeats == p.maxSeats) {
            p.status = Status.Funded;
        }
        emit PoolJoined(poolId, msg.sender, uint8(idx), fee);
    }

    function lockPool(bytes32 poolId, uint64 settleWindow) external whenNotPaused nonReentrant {
        Pool storage p = _pools[poolId];
        if (msg.sender != p.authority) revert OnlyHost();
        if (p.status != Status.Funded) revert BadStatus();
        if (settleWindow < 5 minutes || settleWindow > 24 hours) revert InvalidParam();

        p.protocolAmount = uint128((uint256(p.gross) * p.protocolBps) / 10_000);
        p.burnAmount = uint128((uint256(p.gross) * p.burnBps) / 10_000);
        p.prizeFund = p.gross - p.protocolAmount - p.burnAmount;

        uint256 bond;
        if (p.entryFee >= 1_000e18) {
            bond = (uint256(p.prizeFund) * BOND_BPS_OF_PRIZE) / 10_000;
            uint256 floorBond = (uint256(p.gross) * BOND_BPS_OF_GROSS) / 10_000;
            if (floorBond > bond) bond = floorBond;
            p.hostBond = uint128(bond);
        }

        p.status = Status.Locked;
        p.lockedAt = uint64(block.timestamp);
        p.settleBy = p.lockedAt + settleWindow;

        if (bond > 0) {
            bool ok = chips.transferFrom(msg.sender, address(this), bond);
            if (!ok) revert NoBond();
        }

        emit PoolLocked(poolId, p.hostBond);
    }

    function cancelOpen(bytes32 poolId) external {
        Pool storage p = _pools[poolId];
        if (msg.sender != p.authority) revert OnlyHost();
        if (p.status != Status.Open && p.status != Status.Funded) revert BadStatus();
        p.status = Status.Cancelled;
        emit PoolCancelled(poolId, "host-pre-lock", false);
    }

    /// @notice Expire an Open or Funded pool strictly after its signed `expiresAt` timestamp (H1).
    function expirePool(bytes32 poolId) external {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Open && p.status != Status.Funded) revert BadStatus();
        if (block.timestamp < p.expiresAt) revert TooEarly();
        p.status = Status.Expired;
        emit PoolExpired(poolId);
    }

    function settlePool(
        bytes32 poolId,
        Payout[] memory payoutPlan,
        uint64 deadline,
        uint256 nonce,
        bytes memory hostSig,
        bytes memory edgeSig
    ) external nonReentrant {
        bool modeB;
        {
            Pool storage p = _pools[poolId];
            if (p.status != Status.Locked) revert BadStatus();
            uint64 eff = p.settleBy + p.pauseDelta;
            modeB = block.timestamp > eff;
            if (block.timestamp > deadline) revert BadDeadline();
            if (modeB && block.timestamp > eff + p.refundGrace + 24 hours) revert TooLate();

            bytes32 structHash = settleStructHash(poolId, payoutPlan, deadline, nonce, p.authority);
            bytes32 d = EIP712.digest(_domainSep(), structHash);
            if (!modeB) {
                if (!_verifyHost(d, hostSig, p.authority)) revert BadSignature();
            }
            if (_recover(d, edgeSig) != edgeSigner) revert BadSignature();
            if (nonce != p.settleNonce) revert BadSignature();
            p.settleNonce += 1;
        }
        _applySettle(poolId, payoutPlan, modeB);
    }

    function submitAbandon(
        bytes32 poolId,
        address accusedSeat,
        uint8 reason,
        uint64 seqAtDisconnect,
        uint8 afkStrikes,
        uint64 deadline,
        bytes calldata edgeSig
    ) external nonReentrant {
        _abandon(
            poolId, accusedSeat, reason, seqAtDisconnect, afkStrikes, deadline, edgeSig, "", false
        );
    }

    function submitAbandonDual(
        bytes32 poolId,
        address accusedSeat,
        uint8 reason,
        uint64 seqAtDisconnect,
        uint8 afkStrikes,
        uint64 deadline,
        bytes calldata edgeSig,
        bytes calldata hostSig
    ) external nonReentrant {
        _abandon(
            poolId,
            accusedSeat,
            reason,
            seqAtDisconnect,
            afkStrikes,
            deadline,
            edgeSig,
            hostSig,
            true
        );
    }

    function claimMatch(bytes32 poolId) external nonReentrant {
        _claim(poolId, msg.sender);
    }

    function claimFor(bytes32 poolId, address player) external nonReentrant {
        if (msg.sender != claimHub) revert OnlyClaimHub();
        _claim(poolId, player);
    }

    function claimable(bytes32 poolId, address player) external view returns (uint256) {
        return credit[poolId][player];
    }

    function refundJoin(bytes32 poolId) external nonReentrant {
        Pool storage p = _pools[poolId];
        uint256 amt;
        if (p.status == Status.Settled) {
            if (block.timestamp < p.claimUnlockAt) revert DisputeLocked();
            amt = credit[poolId][msg.sender];
        } else if (p.status == Status.Cancelled || p.status == Status.Expired) {
            // H3 Option A: prefer explicit `credit` (which may include slashed host bond share)
            // before falling back to bare `entryFee` for simple pre-lock cancels/expirations.
            amt = credit[poolId][msg.sender] != 0
                ? credit[poolId][msg.sender]
                : (creditedJoin[poolId][msg.sender] ? uint256(p.entryFee) : 0);
        } else {
            revert BadStatus();
        }
        if (amt == 0) revert NothingToClaim();
        if (claimed[poolId][msg.sender]) revert AlreadyClaimed();
        claimed[poolId][msg.sender] = true;
        credit[poolId][msg.sender] = 0;
        bool ok = chips.transferWithMemo(msg.sender, amt, MEMO_PRIZE);
        if (!ok) revert InvalidParam();
        emit RefundClaimed(poolId, msg.sender, amt);
    }

    function timeoutRefund(bytes32 poolId, bool unresolvable, bytes memory attestationSig)
        external
        nonReentrant
    {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Locked) revert BadStatus();
        uint64 refundAt = p.settleBy + p.pauseDelta + p.refundGrace;
        if (block.timestamp < refundAt) revert TooEarly();
        if (!unresolvable) revert BadSignature();
        bytes32 msgHash =
            keccak256(abi.encodePacked("Ludo unresolvable", poolId, block.chainid, address(this)));
        if (_recover(msgHash, attestationSig) != edgeSigner) revert BadSignature();

        uint256 slashed;
        if (p.hostBond != 0 && !p.bondSlashed) {
            slashed = p.hostBond;
            p.hostBond = 0;
            p.bondSlashed = true;
            emit BondSlashed(poolId, slashed);
        }
        p.status = Status.Cancelled;
        _refundAllJoins(poolId, p, slashed);
        emit PoolCancelled(poolId, "unresolvable", p.bondSlashed);
    }

    function settleStructHash(
        bytes32 poolId,
        Payout[] memory payoutPlan,
        uint64 deadline,
        uint256 nonce,
        address authority
    ) public pure returns (bytes32) {
        bytes32 planHash = keccak256(abi.encode(payoutPlan));
        return keccak256(abi.encode(SETTLE_TYPEHASH, poolId, planHash, nonce, deadline, authority));
    }

    function lobbyTicketHash(LobbyTicket memory t) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                LOBBY_TYPEHASH,
                t.poolId,
                t.roomCode,
                t.matchId,
                t.host,
                t.seatsHash,
                t.gameMode,
                t.shape,
                t.maxSeats,
                t.poolKind,
                t.entryFee,
                t.protocolBps,
                t.burnBps,
                t.lobbyTtl,
                t.issuedAt
            )
        );
        return EIP712.digest(_domainSep(), structHash);
    }

    function _applySettle(bytes32 poolId, Payout[] memory payoutPlan, bool modeB)
        private
    {
        Pool storage p = _pools[poolId];
        {
            uint256 sum;
            for (uint256 i = 0; i < payoutPlan.length; i++) {
                if (payoutPlan[i].amount == 0) revert InvalidParam();
                sum += payoutPlan[i].amount;
                if (seatIndex[poolId][payoutPlan[i].addr] == 0) revert NotSeated();
            }
            if (payoutPlan.length == 2 && payoutPlan[0].addr == payoutPlan[1].addr) revert InvalidParam();
            if (sum != p.prizeFund) revert SumMismatch();

            if (p.shape == uint8(PoolShape.OneVsOne)) {
                if (payoutPlan.length != 1) revert InvalidParam();
            } else {
                if (payoutPlan.length != 2) revert InvalidParam();
                bool swapOrder = seatIndex[poolId][payoutPlan[0].addr] > seatIndex[poolId][payoutPlan[1].addr];
                uint256 aAmt = swapOrder ? payoutPlan[1].amount : payoutPlan[0].amount;
                uint256 bAmt = swapOrder ? payoutPlan[0].amount : payoutPlan[1].amount;
                if (p.shape == uint8(PoolShape.TwoVsTwo)) {
                    if (!_isTeamPair(poolId, payoutPlan[0].addr, payoutPlan[1].addr)) revert NotTeammates();
                    uint256 half = uint256(p.prizeFund) / 2;
                    if (aAmt != half + (uint256(p.prizeFund) % 2) || bAmt != half) revert SumMismatch();
                } else {
                    uint256 firstDue = (uint256(p.prizeFund) * 75) / 100;
                    if ((aAmt >= bAmt ? aAmt : bAmt) != firstDue || (aAmt >= bAmt ? bAmt : aAmt) != uint256(p.prizeFund) - firstDue) {
                        revert SumMismatch();
                    }
                }
            }
        }

        uint256 slashed;
        if (modeB && p.hostBond != 0 && !p.bondSlashed) {
            slashed = p.hostBond;
            p.hostBond = 0;
            p.bondSlashed = true;
            emit BondSlashed(poolId, slashed);
        }

        p.resultHash = keccak256(abi.encode(payoutPlan));
        p.status = Status.Settled;
        p.settledAt = uint64(block.timestamp);
        uint64 dw =
            p.entryFee >= 10_000e18 ? 10 minutes : p.entryFee >= 1_000e18 ? 5 minutes : 2 minutes;
        p.claimUnlockAt = p.settledAt + dw;

        uint256 distributed;
        for (uint256 i = 0; i < payoutPlan.length; i++) {
            uint256 amt = payoutPlan[i].amount;
            if (slashed != 0) {
                uint256 share = (slashed * amt) / p.prizeFund;
                amt += share;
                distributed += share;
            }
            credit[poolId][payoutPlan[i].addr] += amt;
        }
        if (slashed > distributed && payoutPlan.length > 0) {
            credit[poolId][payoutPlan[0].addr] += (slashed - distributed);
        }

        if (p.burnAmount != 0) {
            uint256 supplyBefore = chips.totalSupply();
            chips.burnWithMemo(p.burnAmount, MEMO_BURN);
            uint256 burned = supplyBefore - chips.totalSupply();
            if (burned != p.burnAmount) revert BurnFailed();
            cumulativeBurned += burned;
        }
        if (p.protocolAmount != 0) {
            if (!chips.transferWithMemo(owner, p.protocolAmount, MEMO_FEE)) {
                revert TransferFailed();
            }
            cumulativeFees += p.protocolAmount;
        }
        if (p.hostBond != 0 && !p.bondSlashed) {
            uint256 bond = p.hostBond;
            p.hostBond = 0;
            if (!chips.transferWithMemo(p.authority, bond, MEMO_BOND)) {
                revert TransferFailed();
            }
        }
        emit PoolSettled(poolId, modeB ? 1 : 0, p.resultHash, p.prizeFund);
    }

    function _claim(bytes32 poolId, address player) private {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Settled) revert NotSettled();
        if (block.timestamp < p.claimUnlockAt) revert DisputeLocked();
        if (claimed[poolId][player]) revert AlreadyClaimed();
        uint256 amt = credit[poolId][player];
        if (amt == 0) revert NothingToClaim();
        claimed[poolId][player] = true;
        credit[poolId][player] = 0;
        bool ok = chips.transferWithMemo(player, amt, MEMO_PRIZE);
        if (!ok) revert InvalidParam();
        emit PrizeClaimed(poolId, player, amt);
    }

    function _abandon(
        bytes32 poolId,
        address accusedSeat,
        uint8 reason,
        uint64 seqAtDisconnect,
        uint8 afkStrikes,
        uint64 deadline,
        bytes memory edgeSig,
        bytes memory hostSig,
        bool dual
    ) private {
        Pool storage p = _pools[poolId];
        if (p.status != Status.Locked) revert BadStatus();
        if (block.timestamp > deadline) revert BadDeadline();
        if (seatIndex[poolId][accusedSeat] == 0) revert NotSeated();

        bytes32 structHash = keccak256(
            abi.encode(
                ABANDON_TYPEHASH, poolId, accusedSeat, reason, seqAtDisconnect, afkStrikes, deadline
            )
        );
        bytes32 d = EIP712.digest(_domainSep(), structHash);
        if (_recover(d, edgeSig) != edgeSigner) revert BadSignature();

        if (reason == uint8(AbandonReason.AfkDisconnect) && afkStrikes < AFK_STRIKES_REQUIRED) {
            revert InsufficientStrikes();
        }
        if (deadline > p.settleBy + p.pauseDelta) revert DeadlineAfterWindow();
        if (dual) {
            if (hostSig.length == 0 || !_verifyHost(d, hostSig, p.authority)) {
                revert BadSignature();
            }
        }

        // C3: single-use abandon digest replay protection
        if (usedAbandonDigest[d]) revert AbandonAlreadyUsed();
        usedAbandonDigest[d] = true;

        uint256 burned;
        if (!dual) {
            p.status = Status.Cancelled;
            _refundAllJoins(poolId, p, 0);
        } else {
            // C3: accusedSeat must still hold a credited join; prevent double-slash & recalculate from gross
            if (!creditedJoin[poolId][accusedSeat]) revert AlreadyAbandoned();
            creditedJoin[poolId][accusedSeat] = false;

            uint256 stake = p.entryFee;
            burned = stake / 2;
            if (burned != 0) {
                uint256 supplyBefore = chips.totalSupply();
                chips.burnWithMemo(burned, MEMO_ABANDON);
                uint256 actualBurned = supplyBefore - chips.totalSupply();
                if (actualBurned != burned) revert BurnFailed();
                cumulativeBurned += actualBurned;
            }
            p.gross -= uint128(burned);
            p.protocolAmount = uint128((uint256(p.gross) * p.protocolBps) / 10_000);
            p.burnAmount = uint128((uint256(p.gross) * p.burnBps) / 10_000);
            p.prizeFund = p.gross - p.protocolAmount - p.burnAmount;
        }
        emit AbandonResolved(poolId, accusedSeat, dual, burned);
    }

    function _refundAllJoins(bytes32 poolId, Pool storage p, uint256 slashedBond) private {
        address[] storage seats = _seats[poolId];
        uint256 creditedCount;
        uint256 nonHostCount;
        address firstNonHost;

        for (uint256 i = 0; i < seats.length; i++) {
            address s = seats[i];
            if (creditedJoin[poolId][s] && !claimed[poolId][s]) {
                credit[poolId][s] = p.entryFee;
                creditedCount += 1;
                if (s != p.authority) {
                    nonHostCount += 1;
                    if (firstNonHost == address(0)) firstNonHost = s;
                }
            }
        }

        // H3 Option A: split slashed host bond equally across non-host seated players
        if (slashedBond != 0) {
            if (nonHostCount > 0) {
                uint256 share = slashedBond / nonHostCount;
                uint256 rem = slashedBond % nonHostCount;
                for (uint256 i = 0; i < seats.length; i++) {
                    address s = seats[i];
                    if (s != p.authority && creditedJoin[poolId][s] && !claimed[poolId][s]) {
                        credit[poolId][s] += share;
                    }
                }
                if (rem != 0 && firstNonHost != address(0)) {
                    credit[poolId][firstNonHost] += rem;
                }
            } else {
                if (!chips.transferWithMemo(owner, slashedBond, MEMO_BOND)) {
                    revert TransferFailed();
                }
            }
        }

        // Sweep any residual forfeited surplus from a prior dual-abandon so zero CHIPS are stranded
        uint256 refundedTotal = creditedCount * uint256(p.entryFee);
        if (p.gross > refundedTotal) {
            uint256 surplus = uint256(p.gross) - refundedTotal;
            p.gross = uint128(refundedTotal);
            if (!chips.transferWithMemo(owner, surplus, MEMO_FEE)) {
                revert TransferFailed();
            }
            cumulativeFees += surplus;
        }

        if (p.hostBond != 0 && !p.bondSlashed) {
            uint256 bond = p.hostBond;
            p.hostBond = 0;
            if (!chips.transferWithMemo(p.authority, bond, MEMO_BOND)) {
                revert TransferFailed();
            }
        }
    }

    function _requireShapeSeats(uint8 shape, uint8 maxSeats) private pure {
        if (shape > uint8(PoolShape.FourPlayer)) revert InvalidParam();
        if (shape == uint8(PoolShape.OneVsOne) && maxSeats != 2) revert InvalidParam();
        if (shape != uint8(PoolShape.OneVsOne) && maxSeats != 4) revert InvalidParam();
    }

    function _isTeamPair(bytes32 poolId, address a, address b) private view returns (bool) {
        uint8 ca = _seatColors[poolId][seatIndex[poolId][a] - 1];
        uint8 cb = _seatColors[poolId][seatIndex[poolId][b] - 1];
        bool teamGB = (ca == 1 && cb == 4) || (ca == 4 && cb == 1);
        bool teamRY = (ca == 3 && cb == 2) || (ca == 2 && cb == 3);
        return teamGB || teamRY;
    }

    function _domainSep() private view returns (bytes32) {
        return EIP712.domainHash("LudoBase MatchPool", address(this));
    }

    function _recover(bytes32 digestHash, bytes memory sig) private pure returns (address) {
        return ECDSA.recover(digestHash, sig);
    }

    function _verifyHost(bytes32 digestHash, bytes memory sig, address host)
        private
        view
        returns (bool)
    {
        if (ECDSA.recover(digestHash, sig) == host) return true;
        if (host.code.length == 0) return false;
        try IERC1271(host).isValidSignature(digestHash, sig) returns (bytes4 magic) {
            return magic == IERC1271.isValidSignature.selector;
        } catch {
            return false;
        }
    }
}
