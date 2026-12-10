// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentRegistry} from "../src/AgentRegistry.sol";
import {RunEscrow} from "../src/RunEscrow.sol";
import {SealedRoomEscrow} from "../src/SealedRoomEscrow.sol";
import {SafeToken} from "../src/libraries/SafeToken.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

contract BlacklistableUSDC is IERC20 {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public blacklisted;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function setBlacklisted(address who, bool status) external {
        blacklisted[who] = status;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (blacklisted[to]) revert("blacklisted");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (blacklisted[from] || blacklisted[to]) revert("blacklisted");
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        allowance[from][msg.sender] = a - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract FeeOnTransferToken is IERC20 {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        // Takes 1% fee so recipient gets less than `amount`
        balanceOf[to] += (amount * 99) / 100;
        return true;
    }
}

contract ReentrantToken is IERC20 {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    address public target;
    bytes public attackCalldata;
    bool public armed;
    bool public reentered;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function arm(address t, bytes calldata cd) external {
        target = t;
        attackCalldata = cd;
        armed = true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (armed) {
            armed = false;
            (bool ok,) = target.call(attackCalldata);
            if (ok) reentered = true;
        }
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        if (armed) {
            armed = false;
            (bool ok,) = target.call(attackCalldata);
            if (ok) reentered = true;
        }
        return true;
    }
}

contract EnterpriseAuditTest is Test {
    AgentRegistry registry;
    RunEscrow escrow;
    SealedRoomEscrow roomEscrow;
    BlacklistableUSDC usdc;

    address owner = address(0xA11CE);
    address operator = address(0xB0B);
    address treasury = address(0x71);
    address publisher = address(0x1111);
    address payer = address(0x2222);
    address winner = address(0x3333);
    address recovery = address(0x4444);
    address attacker = address(0xBAD);

    uint256 agentId;

    function setUp() public {
        usdc = new BlacklistableUSDC();
        usdc.mint(payer, 50_000_000);

        registry = new AgentRegistry(owner);
        vm.prank(owner);
        agentId = registry.registerAgent(keccak256("compose-http"), publisher, 2000, 250_000, "HTTP worker");

        escrow = new RunEscrow(owner, operator, treasury, address(registry), address(usdc), 500);
        roomEscrow = new SealedRoomEscrow(owner, operator, treasury, address(usdc), 500);
    }

    function testPublisherSpoofingBlocked() public {
        vm.prank(attacker);
        vm.expectRevert(AgentRegistry.UnauthorizedPublisher.selector);
        registry.registerAgent(keccak256("fake"), publisher, 2000, 10_000, "Spoofed");
    }

    function testUsdcBlacklistCannotDoSRunSettlement() public {
        bytes32 runId = keccak256("run-blacklist");
        vm.startPrank(payer);
        usdc.approve(address(escrow), 250_000);
        escrow.fundRun(runId, agentId, 250_000);
        vm.stopPrank();

        // Publisher gets blacklisted on USDC before settlement
        usdc.setBlacklisted(publisher, true);

        // Settlement MUST NOT revert; treasury gets paid, publisher is credited in `claimable`
        vm.prank(operator);
        escrow.settleWithReceipt(runId, keccak256("root"), keccak256("report"), "morse-1");

        assertEq(escrow.totalEscrowedUsdc(), 0);
        assertEq(usdc.balanceOf(treasury), 202_500);
        assertEq(escrow.claimable(publisher), 47_500);
        assertEq(escrow.totalClaimableUsdc(), 47_500);

        // Blacklisted publisher recovers funds to a clean recovery wallet
        vm.prank(publisher);
        escrow.claimWithdrawal(recovery);
        assertEq(usdc.balanceOf(recovery), 47_500);
        assertEq(escrow.totalClaimableUsdc(), 0);
    }

    function testUsdcBlacklistCannotDoSRoomSettlementOrUnusedRefund() public {
        bytes32 roomId = keccak256("room-blacklist");
        uint64 deadline = uint64(block.timestamp + 1 hours);

        vm.startPrank(payer);
        roomEscrow.createRoom(roomId, SealedRoomEscrow.RoomMode.SealedAuction, keccak256("c1"), 250_000, deadline);
        usdc.approve(address(roomEscrow), 250_000);
        roomEscrow.fundRoom(roomId, 250_000);
        vm.stopPrank();

        // Auction winner gets blacklisted on USDC
        usdc.setBlacklisted(winner, true);

        // Settlement succeeds: requester gets 50_000 unused refund immediately, treasury gets 10_000, winner gets claimable 190_000
        vm.prank(operator);
        roomEscrow.settleRoom(roomId, winner, 200_000, keccak256("tr"), keccak256("rd"), "morse-room");

        assertEq(roomEscrow.totalEscrowedUsdc(), 0);
        assertEq(usdc.balanceOf(payer), 49_800_000);
        assertEq(usdc.balanceOf(treasury), 10_000);
        assertEq(roomEscrow.claimable(winner), 190_000);

        vm.prank(winner);
        roomEscrow.claimWithdrawal(recovery);
        assertEq(usdc.balanceOf(recovery), 190_000);
    }

    function testFeeOnTransferTokenRejected() public {
        FeeOnTransferToken fot = new FeeOnTransferToken();
        fot.mint(payer, 1_000_000);
        RunEscrow fotEscrow = new RunEscrow(owner, operator, treasury, address(registry), address(fot), 500);

        vm.startPrank(payer);
        fot.approve(address(fotEscrow), 250_000);
        vm.expectRevert(SafeToken.FeeOnTransferUnsupported.selector);
        fotEscrow.fundRun(keccak256("fot-run"), agentId, 250_000);
        vm.stopPrank();
    }

    function testReentrancyBlocked() public {
        ReentrantToken rtok = new ReentrantToken();
        rtok.mint(payer, 5_000_000);
        RunEscrow rEscrow = new RunEscrow(owner, operator, treasury, address(registry), address(rtok), 500);

        bytes32 runId = keccak256("reenter-run");
        vm.startPrank(payer);
        rtok.approve(address(rEscrow), 1_000_000);
        // Arm token to re-enter fundRun during transferFrom
        rtok.arm(
            address(rEscrow),
            abi.encodeWithSelector(RunEscrow.fundRun.selector, keccak256("reenter-2"), agentId, uint96(250_000))
        );
        rEscrow.fundRun(runId, agentId, 250_000);
        vm.stopPrank();

        assertFalse(rtok.reentered(), "reentrancy should be blocked");
    }

    function testRescueCannotTouchEscrowedUsdc() public {
        vm.prank(owner);
        vm.expectRevert(RunEscrow.CannotRescueEscrowToken.selector);
        escrow.rescueNonEscrowToken(address(usdc), owner, 1);

        // Stray non-USDC token CAN be rescued
        BlacklistableUSDC stray = new BlacklistableUSDC();
        stray.mint(address(escrow), 12345);
        vm.prank(owner);
        escrow.rescueNonEscrowToken(address(stray), recovery, 12345);
        assertEq(stray.balanceOf(recovery), 12345);
    }

    function testRoomRequiresNonZeroAttestationAnchors() public {
        bytes32 roomId = keccak256("room-no-root");
        uint64 deadline = uint64(block.timestamp + 1 hours);
        vm.prank(payer);
        roomEscrow.createRoom(roomId, SealedRoomEscrow.RoomMode.SealedChat, keccak256("c1"), 0, deadline);

        vm.prank(operator);
        vm.expectRevert(SealedRoomEscrow.InvalidHash.selector);
        roomEscrow.settleRoom(roomId, address(0), 0, bytes32(0), keccak256("rd"), "morse");
    }

    function testPaidRoomCannotSettleBeforeFunding() public {
        bytes32 roomId = keccak256("room-unfunded");
        uint64 deadline = uint64(block.timestamp + 1 hours);
        vm.prank(payer);
        roomEscrow.createRoom(roomId, SealedRoomEscrow.RoomMode.SealedAuction, keccak256("c1"), 250_000, deadline);

        vm.prank(operator);
        vm.expectRevert(SealedRoomEscrow.BadStatus.selector);
        roomEscrow.settleRoom(roomId, address(0), 0, keccak256("tr"), keccak256("rd"), "morse");
    }

    function testFuzz_RunEscrowExactConservation(uint96 price, uint16 pubBps, uint16 platBps) public {
        price = uint96(bound(price, 1, 10_000_000));
        pubBps = uint16(bound(pubBps, 0, 9500));
        platBps = uint16(bound(platBps, 0, 2000));

        vm.prank(owner);
        escrow.setPlatformFeeBps(platBps);
        vm.prank(owner);
        uint256 id = registry.registerAgent(keccak256("fuzz"), publisher, pubBps, price, "FuzzAgent");

        uint256 pubBefore = usdc.balanceOf(publisher);
        uint256 treBefore = usdc.balanceOf(treasury);

        bytes32 runId = keccak256(abi.encode(price, pubBps, platBps));
        vm.startPrank(payer);
        usdc.approve(address(escrow), price);
        escrow.fundRun(runId, id, price);
        vm.stopPrank();

        vm.prank(operator);
        escrow.settleWithReceipt(runId, keccak256("r"), keccak256("d"), "m");

        uint256 pubGain = usdc.balanceOf(publisher) - pubBefore;
        uint256 treGain = usdc.balanceOf(treasury) - treBefore;
        assertEq(pubGain + treGain, price, "exact USDC conservation");
        assertEq(escrow.totalEscrowedUsdc(), 0);
    }

    function testFuzz_RoomEscrowExactConservation(uint96 funded, uint96 clearing, uint16 platBps) public {
        funded = uint96(bound(funded, 1, 10_000_000));
        clearing = uint96(bound(clearing, 0, funded));
        platBps = uint16(bound(platBps, 0, 2000));

        vm.prank(owner);
        roomEscrow.setPlatformFeeBps(platBps);

        bytes32 roomId = keccak256(abi.encode(funded, clearing, platBps));
        uint64 deadline = uint64(block.timestamp + 1 hours);

        uint256 payerBefore = usdc.balanceOf(payer);
        uint256 winnerBefore = usdc.balanceOf(winner);
        uint256 treBefore = usdc.balanceOf(treasury);

        vm.startPrank(payer);
        roomEscrow.createRoom(roomId, SealedRoomEscrow.RoomMode.SealedAuction, keccak256("c"), funded, deadline);
        usdc.approve(address(roomEscrow), funded);
        roomEscrow.fundRoom(roomId, funded);
        vm.stopPrank();

        vm.prank(operator);
        roomEscrow.settleRoom(roomId, clearing > 0 ? winner : address(0), clearing, keccak256("tr"), keccak256("rd"), "m");

        uint256 payerSpent = payerBefore - usdc.balanceOf(payer);
        uint256 winnerGain = usdc.balanceOf(winner) - winnerBefore;
        uint256 treGain = usdc.balanceOf(treasury) - treBefore;

        assertEq(payerSpent, clearing, "requester only pays clearing price");
        assertEq(winnerGain + treGain, clearing, "exact USDC conservation");
        assertEq(roomEscrow.totalEscrowedUsdc(), 0);
    }
}
