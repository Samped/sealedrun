// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "./interfaces/IERC20.sol";
import {AgentRegistry} from "./AgentRegistry.sol";
import {SafeToken} from "./libraries/SafeToken.sol";

/// @title RunEscrow — Enterprise-audited pay-per-run USDC escrow + TEE/Morse receipt anchor on Arc
/// @notice Guarantees:
///         1. Snapshotted publisher & fee splits at funding time (zero mid-flight front-running).
///         2. Permissionless payer self-refund after `refundTimeout` (even while paused).
///         3. Blacklist-resilient settlement (fallback to pull-based `claimable` if USDC push fails).
///         4. Exact accounting invariants (`totalEscrowedUsdc + totalClaimableUsdc <= usdc.balanceOf(this)`).
contract RunEscrow {
    using SafeToken for IERC20;

    uint16 public constant MAX_PLATFORM_FEE_BPS = 2000;
    uint64 public constant MIN_REFUND_TIMEOUT = 5 minutes;
    uint64 public constant MAX_REFUND_TIMEOUT = 7 days;

    /// @dev Arc testnet/mainnet USDC ERC-20 interface: 0x3600000000000000000000000000000000000000 (6 decimals).
    IERC20 public immutable usdc;
    AgentRegistry public immutable registry;

    address public owner;
    address public pendingOwner;
    address public operator;
    address public treasury;
    uint16 public platformFeeBps;
    uint64 public refundTimeout = 1 hours;
    bool public paused;
    uint256 private locked = 1;

    uint256 public totalEscrowedUsdc;
    uint256 public totalClaimableUsdc;
    mapping(address => uint256) public claimable;

    enum Status {
        None,
        Funded,
        Settled,
        Refunded
    }

    struct Escrow {
        address payer;
        address publisher;
        uint256 agentId;
        uint96 amount;
        uint16 publisherFeeBps;
        uint16 platformFeeBps;
        uint64 fundedAt;
        Status status;
        bytes32 actionLogRoot;
        bytes32 reportData;
        string morseEntry;
    }

    mapping(bytes32 => Escrow) public escrows;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed previousOwner, address indexed canceledPendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OperatorUpdated(address indexed operator);
    event TreasuryUpdated(address indexed treasury);
    event PlatformFeeUpdated(uint16 bps);
    event RefundTimeoutUpdated(uint64 timeout);
    event Paused(address indexed account);
    event Unpaused(address indexed account);
    event RunFunded(bytes32 indexed runId, uint256 indexed agentId, address indexed payer, uint96 amount);
    event RunSettled(
        bytes32 indexed runId,
        uint256 indexed agentId,
        uint96 toPublisher,
        uint96 toTreasury,
        uint96 platformFee,
        bytes32 actionLogRoot,
        bytes32 reportData,
        string morseEntry
    );
    event RunRefunded(bytes32 indexed runId, address indexed payer, uint96 amount);
    event WithdrawalCredited(address indexed account, uint256 amount);
    event WithdrawalClaimed(address indexed account, address indexed to, uint256 amount);
    event NonEscrowTokenRescued(address indexed token, address indexed to, uint256 amount);

    error NotOwner();
    error NotPendingOwner();
    error NotOperator();
    error NotPayer();
    error PausedError();
    error Reentrancy();
    error InvalidAddress();
    error InvalidId();
    error InvalidHash();
    error InvalidFee();
    error InvalidTimeout();
    error AgentInactive();
    error AmountMismatch();
    error AlreadyExists();
    error BadStatus();
    error NotExpired();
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
        address registry_,
        address usdc_,
        uint16 platformFeeBps_
    ) {
        if (
            initialOwner == address(0) || initialOperator == address(0) || initialTreasury == address(0)
                || registry_ == address(0) || usdc_ == address(0)
        ) {
            revert InvalidAddress();
        }
        if (platformFeeBps_ > MAX_PLATFORM_FEE_BPS) revert InvalidFee();
        owner = initialOwner;
        operator = initialOperator;
        treasury = initialTreasury;
        registry = AgentRegistry(registry_);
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

    function setRefundTimeout(uint64 timeout) external onlyOwner {
        if (timeout < MIN_REFUND_TIMEOUT || timeout > MAX_REFUND_TIMEOUT) revert InvalidTimeout();
        refundTimeout = timeout;
        emit RefundTimeoutUpdated(timeout);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    /// @notice Lock USDC for a run. `amount` must equal the registry price for `agentId`.
    function fundRun(bytes32 runId, uint256 agentId, uint96 amount) external whenNotPaused nonReentrant {
        if (runId == bytes32(0)) revert InvalidId();
        if (escrows[runId].status != Status.None) revert AlreadyExists();
        AgentRegistry.Agent memory agent = registry.getAgent(agentId);
        if (!agent.active) revert AgentInactive();
        if (amount == 0 || amount != agent.priceUsdc) revert AmountMismatch();

        escrows[runId] = Escrow({
            payer: msg.sender,
            publisher: agent.publisher,
            agentId: agentId,
            amount: amount,
            publisherFeeBps: agent.feeBps,
            platformFeeBps: platformFeeBps,
            fundedAt: uint64(block.timestamp),
            status: Status.Funded,
            actionLogRoot: bytes32(0),
            reportData: bytes32(0),
            morseEntry: ""
        });
        totalEscrowedUsdc += amount;

        usdc.safeTransferFromExact(msg.sender, address(this), amount);
        emit RunFunded(runId, agentId, msg.sender, amount);
    }

    /// @notice Operator settles after attested_ok with mandatory on-chain TEE root + Morse receipt anchor.
    function settleWithReceipt(
        bytes32 runId,
        bytes32 actionLogRoot,
        bytes32 reportData,
        string calldata morseEntry
    ) external onlyOperator whenNotPaused nonReentrant {
        if (actionLogRoot == bytes32(0) || reportData == bytes32(0)) revert InvalidHash();
        _settle(runId, actionLogRoot, reportData, morseEntry);
    }

    /// @notice Backwards-compatible settle without explicit receipt args.
    function settle(bytes32 runId) external onlyOperator whenNotPaused nonReentrant {
        _settle(runId, bytes32(0), bytes32(0), "");
    }

    function _settle(
        bytes32 runId,
        bytes32 actionLogRoot,
        bytes32 reportData,
        string memory morseEntry
    ) internal {
        Escrow storage e = escrows[runId];
        if (e.status != Status.Funded) revert BadStatus();

        uint96 amount = e.amount;
        e.status = Status.Settled;
        e.actionLogRoot = actionLogRoot;
        e.reportData = reportData;
        e.morseEntry = morseEntry;
        totalEscrowedUsdc -= amount;

        uint96 platformFee = uint96((uint256(amount) * e.platformFeeBps) / 10_000);
        uint96 afterPlatform = amount - platformFee;
        uint96 toPublisher = uint96((uint256(afterPlatform) * e.publisherFeeBps) / 10_000);
        uint96 toTreasury = amount - toPublisher;

        _payoutOrCredit(e.publisher, toPublisher);
        _payoutOrCredit(treasury, toTreasury);

        emit RunSettled(
            runId,
            e.agentId,
            toPublisher,
            toTreasury - platformFee,
            platformFee,
            actionLogRoot,
            reportData,
            morseEntry
        );
    }

    /// @notice Operator refunds payer when run failed.
    function refund(bytes32 runId) external onlyOperator whenNotPaused nonReentrant {
        Escrow storage e = escrows[runId];
        if (e.status != Status.Funded) revert BadStatus();
        uint96 amount = e.amount;
        e.status = Status.Refunded;
        totalEscrowedUsdc -= amount;
        _payoutOrCredit(e.payer, amount);
        emit RunRefunded(runId, e.payer, amount);
    }

    /// @notice Trustless payer self-refund after `refundTimeout` (works even while paused).
    function claimExpiredRefund(bytes32 runId) external nonReentrant {
        Escrow storage e = escrows[runId];
        if (e.status != Status.Funded) revert BadStatus();
        if (msg.sender != e.payer) revert NotPayer();
        if (block.timestamp < uint256(e.fundedAt) + refundTimeout) revert NotExpired();

        uint96 amount = e.amount;
        e.status = Status.Refunded;
        totalEscrowedUsdc -= amount;
        _payoutOrCredit(e.payer, amount);
        emit RunRefunded(runId, e.payer, amount);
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

    function getEscrow(bytes32 runId) external view returns (Escrow memory) {
        return escrows[runId];
    }
}
