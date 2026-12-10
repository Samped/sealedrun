// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AgentRegistry — Enterprise catalog of TEE-pinned agent templates on Arc
/// @notice Publishers (or registry owner) register agents with immutable composeHash pin + pricing.
contract AgentRegistry {
    uint16 public constant MAX_PUBLISHER_FEE_BPS = 9500;
    uint256 public constant MAX_NAME_LENGTH = 128;

    address public owner;
    address public pendingOwner;

    struct Agent {
        bytes32 composeHash;
        address publisher;
        uint16 feeBps; // publisher share of net run price (basis points, max 9500)
        uint96 priceUsdc; // USDC amount with 6 decimals
        bool active;
        string name;
    }

    uint256 public nextAgentId = 1;
    mapping(uint256 => Agent) public agents;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCanceled(address indexed previousOwner, address indexed canceledPendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event AgentRegistered(
        uint256 indexed agentId,
        bytes32 composeHash,
        address indexed publisher,
        uint16 feeBps,
        uint96 priceUsdc,
        string name
    );
    event AgentUpdated(uint256 indexed agentId, uint16 feeBps, uint96 priceUsdc, bool active);
    event AgentPublisherTransferred(
        uint256 indexed agentId,
        address indexed previousPublisher,
        address indexed newPublisher
    );

    error NotOwner();
    error NotPendingOwner();
    error UnauthorizedPublisher();
    error InvalidAddress();
    error InvalidComposeHash();
    error InvalidFee();
    error InvalidName();
    error UnknownAgent();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert InvalidAddress();
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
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

    /// @notice Register an agent pinned to an immutable TEE composeHash.
    /// @dev Prevents publisher spoofing: caller must be `publisher` or registry `owner`.
    function registerAgent(
        bytes32 composeHash,
        address publisher,
        uint16 feeBps,
        uint96 priceUsdc,
        string calldata name
    ) external returns (uint256 agentId) {
        if (composeHash == bytes32(0)) revert InvalidComposeHash();
        if (publisher == address(0)) revert InvalidAddress();
        if (msg.sender != publisher && msg.sender != owner) revert UnauthorizedPublisher();
        if (feeBps > MAX_PUBLISHER_FEE_BPS) revert InvalidFee();
        uint256 nameLen = bytes(name).length;
        if (nameLen == 0 || nameLen > MAX_NAME_LENGTH) revert InvalidName();

        agentId = nextAgentId++;
        agents[agentId] = Agent({
            composeHash: composeHash,
            publisher: publisher,
            feeBps: feeBps,
            priceUsdc: priceUsdc,
            active: true,
            name: name
        });
        emit AgentRegistered(agentId, composeHash, publisher, feeBps, priceUsdc, name);
    }

    function setAgentActive(uint256 agentId, bool active) external {
        Agent storage a = agents[agentId];
        if (a.publisher == address(0)) revert UnknownAgent();
        if (msg.sender != a.publisher && msg.sender != owner) revert NotOwner();
        a.active = active;
        emit AgentUpdated(agentId, a.feeBps, a.priceUsdc, a.active);
    }

    function updatePricing(uint256 agentId, uint16 feeBps, uint96 priceUsdc) external {
        Agent storage a = agents[agentId];
        if (a.publisher == address(0)) revert UnknownAgent();
        if (msg.sender != a.publisher && msg.sender != owner) revert NotOwner();
        if (feeBps > MAX_PUBLISHER_FEE_BPS) revert InvalidFee();
        a.feeBps = feeBps;
        a.priceUsdc = priceUsdc;
        emit AgentUpdated(agentId, feeBps, priceUsdc, a.active);
    }

    function transferAgentPublisher(uint256 agentId, address newPublisher) external {
        Agent storage a = agents[agentId];
        if (a.publisher == address(0)) revert UnknownAgent();
        if (msg.sender != a.publisher && msg.sender != owner) revert NotOwner();
        if (newPublisher == address(0)) revert InvalidAddress();
        address prev = a.publisher;
        a.publisher = newPublisher;
        emit AgentPublisherTransferred(agentId, prev, newPublisher);
    }

    function getAgent(uint256 agentId) external view returns (Agent memory) {
        Agent memory a = agents[agentId];
        if (a.publisher == address(0)) revert UnknownAgent();
        return a;
    }
}
