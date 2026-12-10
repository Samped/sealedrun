// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "./interfaces/IERC20.sol";
import {SafeToken} from "./libraries/SafeToken.sol";

/// @title SealedRoomEscrow — Enterprise-audited on-chain commitments, USDC escrow,
///        and TEE/Morse receipt anchor for all 5 SealedRun confidential A2A room protocols on Arc.
/// @notice Guarantees:
///         1. On-chain entry commitments capped at `MAX_ENTRIES_PER_ROOM` before evaluation.
///         2. Mandatory TEE attestation anchors (`transcriptRoot` & `reportData`) on settlement.
///         3. Automatic unused-budget refund (`fundedAmount - clearingAmount`) to requester.
///         4. Blacklist-resilient payouts (pull-based `claimable` fallback if USDC push fails).
///         5. Permissionless requester self-refund after `deadline` (even while paused).
contract SealedRoomEscrow {
    using SafeToken for IERC20;

    uint16 public constant MAX_PLATFORM_FEE_BPS = 2000;
    uint32 public constant MAX_ENTRIES_PER_ROOM = 256;
    uint64 public constant MAX_ROOM_DURATION = 30 days;

    IERC20 public immutable usdc;

    address public owner;
    address public pendingOwner;
    address public operator;
    address public treasury;
    uint16 public platformFeeBps;
    bool public paused;
    uint256 private locked = 1;

    uint256 public totalEscrowedUsdc;
    uint256 public totalClaimableUsdc;
    mapping(address => uint256) public claimable;

    enum RoomMode {
        SealedAuction,
        SealedChat,
        SealedMatch,
        SealedQuorum,
        SealedDataExchange
    }

    enum RoomStatus {
        None,
        Open,
        Funded,
        Settled,
        Refunded
    }

    struct Room {
        address requester;
        RoomMode mode;
        RoomStatus status;
        bytes32 composeHash;
        uint96 maxBudgetUsdc;
        uint96 fundedAmount;
        uint96 clearingAmount;
        uint16 feeBpsSnapshot;
        uint64 deadline;
        uint32 entryCount;
        address recipient;
        bytes32 transcriptRoot;
        bytes32 reportData;
        string morseEntry;
    }

    mapping(bytes32 => Room) public rooms;
    mapping(bytes32 => mapping(uint32 => bytes32)) public entryCommitments;
    mapping(bytes32 => mapping(uint32 => address)) public entrySubmitters;

    event RoomCreated(
        bytes32 indexed roomId,
        RoomMode indexed mode,
        address indexed requester,
        bytes32 composeHash,
        uint96 maxBudgetUsdc,
        uint64 deadline
    );
    event EntryCommitted(
        bytes32 indexed roomId,
        uint32 indexed index,
        address indexed submitter,
        bytes32 payloadHash
    );
    event RoomFunded(bytes32 indexed roomId, address indexed requester, uint96 amount);
    event RoomSettled(
        bytes32 indexed roomId,
        address indexed recipient,
        uint96 clearingAmount,
        uint96 refundToRequester,
        uint96 platformFee,
        bytes32 transcriptRoot,
        bytes32 reportData,
        string morseEntry
    );
    event RoomRefunded(bytes32 indexed roomId, address indexed requester, uint96 amount);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed previousOwner, address indexed canceledPendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OperatorUpdated(address indexed operator);
    event TreasuryUpdated(address indexed treasury);
    event PlatformFeeUpdated(uint16 bps);
    event Paused(address indexed account);
    event Unpaused(address indexed account);
    event WithdrawalCredited(address indexed account, uint256 amount);
    event WithdrawalClaimed(address indexed account, address indexed to, uint256 amount);
    event NonEscrowTokenRescued(address indexed token, address indexed to, uint256 amount);

    error NotOwner();
    error NotPendingOwner();
    error NotOperator();
    error NotRequester();
    error PausedError();
    error Reentrancy();
    error InvalidAddress();
    error InvalidId();
    error InvalidHash();
    error InvalidFee();
    error InvalidDeadline();
    error AlreadyExists();
    error BadStatus();
    error AmountInvalid();
    error DeadlinePassed();
    error NotExpired();
    error EntryCapReached();
    error NothingToClaim();
    error CannotRescueEscrowToken();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert PausedError();
        _;
    }

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(
        address initialOwner,
        address initialOperator,
        address initialTreasury,
        address usdc_,
        uint16 platformFeeBps_
    ) {
        if (
            initialOwner == address(0) || initialOperator == address(0) || initialTreasury == address(0)
                || usdc_ == address(0)
        ) {
            revert InvalidAddress();
        }
        if (platformFeeBps_ > MAX_PLATFORM_FEE_BPS) revert InvalidFee();
        owner = initialOwner;
        operator = initialOperator;
        treasury = initialTreasury;
        usdc = IERC20(usdc_);
        platformFeeBps = platformFeeBps_;
        emit OwnershipTransferred(address(0), initialOwner);
        emit OperatorUpdated(initialOperator);
        emit TreasuryUpdated(initialTreasury);
        emit PlatformFeeUpdated(platformFeeBps_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert InvalidAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function cancelOwnershipTransfer() external onlyOwner {
        address prev = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferCanceled(owner, prev);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address prev = owner;
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferred(prev, owner);
    }

    function setOperator(address op) external onlyOwner {
        if (op == address(0)) revert InvalidAddress();
        operator = op;
        emit OperatorUpdated(op);
    }

    function setTreasury(address t) external onlyOwner {
        if (t == address(0)) revert InvalidAddress();
        treasury = t;
        emit TreasuryUpdated(t);
    }

    function setPlatformFeeBps(uint16 bps) external onlyOwner {
        if (bps > MAX_PLATFORM_FEE_BPS) revert InvalidFee();
        platformFeeBps = bps;
        emit PlatformFeeUpdated(bps);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    /// @notice Create an on-chain confidential A2A room pinned to a TEE composeHash.
    function createRoom(
        bytes32 roomId,
        RoomMode mode,
        bytes32 composeHash,
        uint96 maxBudgetUsdc,
        uint64 deadline
    ) external whenNotPaused {
        if (roomId == bytes32(0)) revert InvalidId();
        if (rooms[roomId].status != RoomStatus.None) revert AlreadyExists();
        if (composeHash == bytes32(0)) revert InvalidHash();
        if (deadline <= block.timestamp || deadline > block.timestamp + MAX_ROOM_DURATION) {
            revert InvalidDeadline();
        }

        rooms[roomId] = Room({
            requester: msg.sender,
            mode: mode,
            status: RoomStatus.Open,
            composeHash: composeHash,
            maxBudgetUsdc: maxBudgetUsdc,
            fundedAmount: 0,
            clearingAmount: 0,
            feeBpsSnapshot: platformFeeBps,
            deadline: deadline,
            entryCount: 0,
            recipient: address(0),
            transcriptRoot: bytes32(0),
            reportData: bytes32(0),
            morseEntry: ""
        });

        emit RoomCreated(roomId, mode, msg.sender, composeHash, maxBudgetUsdc, deadline);
    }

    /// @notice Commit a sealed entry hash (bid, chat message, dark-pool order, vote, or data hash) on-chain.
    function commitEntry(bytes32 roomId, bytes32 payloadHash) external whenNotPaused {
        Room storage r = rooms[roomId];
        if (r.status != RoomStatus.Open && r.status != RoomStatus.Funded) revert BadStatus();
        if (block.timestamp > r.deadline) revert DeadlinePassed();
        if (payloadHash == bytes32(0)) revert InvalidHash();
        if (r.entryCount >= MAX_ENTRIES_PER_ROOM) revert EntryCapReached();

        uint32 idx = r.entryCount++;
        entryCommitments[roomId][idx] = payloadHash;
        entrySubmitters[roomId][idx] = msg.sender;
        emit EntryCommitted(roomId, idx, msg.sender, payloadHash);
    }

    /// @notice Requester funds USDC escrow for the room (up to maxBudgetUsdc).
    function fundRoom(bytes32 roomId, uint96 amount) external whenNotPaused nonReentrant {
        Room storage r = rooms[roomId];
        if (r.status != RoomStatus.Open) revert BadStatus();
        if (msg.sender != r.requester) revert NotRequester();
        if (block.timestamp > r.deadline) revert DeadlinePassed();
        if (amount == 0 || (r.maxBudgetUsdc > 0 && amount > r.maxBudgetUsdc)) revert AmountInvalid();

        r.fundedAmount = amount;
        r.status = RoomStatus.Funded;
        totalEscrowedUsdc += amount;

        usdc.safeTransferFromExact(msg.sender, address(this), amount);
        emit RoomFunded(roomId, msg.sender, amount);
    }

    /// @notice Operator settles the room after TEE evaluation, pays recipient, refunds unused budget,
    ///         and anchors non-zero transcriptRoot + reportData + Morse entry on-chain.
    function settleRoom(
        bytes32 roomId,
        address recipient,
        uint96 clearingAmount,
        bytes32 transcriptRoot,
        bytes32 reportData,
        string calldata morseEntry
    ) external onlyOperator whenNotPaused nonReentrant {
        Room storage r = rooms[roomId];
        // Paid rooms (maxBudgetUsdc > 0) MUST be Funded before settlement; free rooms (maxBudgetUsdc == 0) may settle from Open.
        if (r.status == RoomStatus.Open) {
            if (r.maxBudgetUsdc > 0) revert BadStatus();
        } else if (r.status != RoomStatus.Funded) {
            revert BadStatus();
        }
        if (transcriptRoot == bytes32(0) || reportData == bytes32(0)) revert InvalidHash();
        if (clearingAmount > r.fundedAmount) revert AmountInvalid();
        if (clearingAmount > 0 && recipient == address(0)) revert InvalidAddress();

        uint96 funded = r.fundedAmount;
        uint96 refundToRequester = funded - clearingAmount;
        uint96 platformFee = uint96((uint256(clearingAmount) * r.feeBpsSnapshot) / 10_000);
        uint96 toRecipient = clearingAmount - platformFee;

        r.status = RoomStatus.Settled;
        r.recipient = recipient;
        r.clearingAmount = clearingAmount;
        r.transcriptRoot = transcriptRoot;
        r.reportData = reportData;
        r.morseEntry = morseEntry;
        if (funded > 0) {
            totalEscrowedUsdc -= funded;
        }

        _payoutOrCredit(recipient, toRecipient);
        _payoutOrCredit(treasury, platformFee);
        _payoutOrCredit(r.requester, refundToRequester);

        emit RoomSettled(
            roomId,
            recipient,
            clearingAmount,
            refundToRequester,
            platformFee,
            transcriptRoot,
            reportData,
            morseEntry
        );
    }

    /// @notice Operator refunds funded room on validation failure / no match.
    function refundRoom(bytes32 roomId) external onlyOperator whenNotPaused nonReentrant {
        Room storage r = rooms[roomId];
        if (r.status != RoomStatus.Funded) revert BadStatus();
        uint96 amount = r.fundedAmount;
        r.status = RoomStatus.Refunded;
        totalEscrowedUsdc -= amount;
        _payoutOrCredit(r.requester, amount);
        emit RoomRefunded(roomId, r.requester, amount);
    }

    /// @notice Trustless requester self-refund after `deadline` (works even while paused).
    function claimExpiredRoomRefund(bytes32 roomId) external nonReentrant {
        Room storage r = rooms[roomId];
        if (r.status != RoomStatus.Funded) revert BadStatus();
        if (msg.sender != r.requester) revert NotRequester();
        if (block.timestamp <= r.deadline) revert NotExpired();

        uint96 amount = r.fundedAmount;
        r.status = RoomStatus.Refunded;
        totalEscrowedUsdc -= amount;
        _payoutOrCredit(r.requester, amount);
        emit RoomRefunded(roomId, r.requester, amount);
    }

    /// @notice Claim fallback balance (e.g. if a push transfer failed due to token blacklist) to any chosen address.
    function claimWithdrawal(address to) external nonReentrant {
        if (to == address(0)) revert InvalidAddress();
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        totalClaimableUsdc -= amount;
        usdc.safeTransfer(to, amount);
        emit WithdrawalClaimed(msg.sender, to, amount);
    }

    /// @notice Rescue accidentally sent non-USDC ERC-20 tokens (cannot ever touch escrowed USDC).
    function rescueNonEscrowToken(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (token == address(usdc)) revert CannotRescueEscrowToken();
        if (token == address(0) || to == address(0)) revert InvalidAddress();
        IERC20(token).safeTransfer(to, amount);
        emit NonEscrowTokenRescued(token, to, amount);
    }

    function _payoutOrCredit(address recipient, uint256 amount) internal {
        if (amount == 0) return;
        if (!usdc.trySafeTransfer(recipient, amount)) {
            claimable[recipient] += amount;
            totalClaimableUsdc += amount;
            emit WithdrawalCredited(recipient, amount);
        }
    }

    function getRoom(bytes32 roomId) external view returns (Room memory) {
        return rooms[roomId];
    }
}
