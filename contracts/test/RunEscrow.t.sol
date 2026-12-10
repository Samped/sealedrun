// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentRegistry} from "../src/AgentRegistry.sol";
import {RunEscrow} from "../src/RunEscrow.sol";
import {SealedRoomEscrow} from "../src/SealedRoomEscrow.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

contract MockUSDC is IERC20 {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        allowance[from][msg.sender] = a - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract RunEscrowTest is Test {
    AgentRegistry registry;
    RunEscrow escrow;
    SealedRoomEscrow roomEscrow;
    MockUSDC usdc;
    address owner = address(0xA11CE);
    address operator = address(0xB0B);
    address treasury = address(0x71);
    address publisher = address(0x1111);
    address payer = address(0x2222);
    address winner = address(0x3333);

    uint256 agentId;

    function setUp() public {
        usdc = new MockUSDC();
        usdc.mint(payer, 10_000_000);

        registry = new AgentRegistry(owner);
        // Hard task: 0.25 USDC (250_000 micro-USDC)
        vm.prank(owner);
        agentId = registry.registerAgent(keccak256("hash"), publisher, 2000, 250_000, "HTTP");
        escrow = new RunEscrow(owner, operator, treasury, address(registry), address(usdc), 500);
        roomEscrow = new SealedRoomEscrow(owner, operator, treasury, address(usdc), 500);
    }

    function testFundSettleWithReceiptAndFeeSnapshot() public {
        bytes32 runId = keccak256("run-1");
        vm.startPrank(payer);
        usdc.approve(address(escrow), 250_000);
        escrow.fundRun(runId, agentId, 250_000);
        vm.stopPrank();

        // Publisher tries to front-run settle by raising feeBps to 9500 after funding
        vm.prank(publisher);
        registry.updatePricing(agentId, 9500, 250_000);

        vm.prank(operator);
        escrow.settleWithReceipt(runId, keccak256("root"), keccak256("report"), "run-1-morse");

        // Snapshotted fees apply: platform 5% = 12_500; after = 237_500; publisher 20% = 47_500; treasury = 202_500
        assertEq(usdc.balanceOf(publisher), 47_500);
        assertEq(usdc.balanceOf(treasury), 202_500);
        assertEq(escrow.getEscrow(runId).actionLogRoot, keccak256("root"));
        assertEq(escrow.getEscrow(runId).morseEntry, "run-1-morse");
    }

    function testTrustlessExpiredRefundWorksEvenWhenPaused() public {
        bytes32 runId = keccak256("run-expired");
        vm.startPrank(payer);
        usdc.approve(address(escrow), 250_000);
        escrow.fundRun(runId, agentId, 250_000);
        vm.stopPrank();

        // Pause contract and warp past refundTimeout (1 hour)
        vm.prank(owner);
        escrow.pause();
        vm.warp(block.timestamp + 1 hours + 1);

        vm.prank(payer);
        escrow.claimExpiredRefund(runId);

        assertEq(usdc.balanceOf(payer), 10_000_000);
        assertEq(uint256(escrow.getEscrow(runId).status), uint256(RunEscrow.Status.Refunded));
    }

    function testSealedRoomAuctionCommitFundSettleAndUnusedRefund() public {
        bytes32 roomId = keccak256("room-auction-1");
        uint64 deadline = uint64(block.timestamp + 1 hours);

        // Create & fund 0.25 USDC max budget
        vm.startPrank(payer);
        roomEscrow.createRoom(
            roomId,
            SealedRoomEscrow.RoomMode.SealedAuction,
            keccak256("compose-v1"),
            250_000,
            deadline
        );
        usdc.approve(address(roomEscrow), 250_000);
        roomEscrow.fundRoom(roomId, 250_000);
        vm.stopPrank();

        // Two agents commit sealed bid hashes on-chain
        vm.prank(winner);
        roomEscrow.commitEntry(roomId, keccak256("sealed-bid-1"));
        vm.prank(publisher);
        roomEscrow.commitEntry(roomId, keccak256("sealed-bid-2"));
        assertEq(roomEscrow.getRoom(roomId).entryCount, 2);

        // TEE clears Vickrey auction at 0.20 USDC (200_000); 0.05 USDC (50_000) refunded to requester
        vm.prank(operator);
        roomEscrow.settleRoom(
            roomId,
            winner,
            200_000,
            keccak256("transcript-root"),
            keccak256("report-data"),
            "room-auction-1-morse"
        );

        // 5% platform fee on 200_000 = 10_000; winner gets 190_000; payer gets 50_000 unused back
        assertEq(usdc.balanceOf(winner), 190_000);
        assertEq(usdc.balanceOf(treasury), 10_000);
        assertEq(usdc.balanceOf(payer), 9_800_000);
        assertEq(roomEscrow.getRoom(roomId).transcriptRoot, keccak256("transcript-root"));
        assertEq(roomEscrow.getRoom(roomId).morseEntry, "room-auction-1-morse");
    }

    function testSealedRoomExpiredSelfRefund() public {
        bytes32 roomId = keccak256("room-expired");
        uint64 deadline = uint64(block.timestamp + 30 minutes);

        vm.startPrank(payer);
        roomEscrow.createRoom(
            roomId,
            SealedRoomEscrow.RoomMode.SealedMatch,
            keccak256("compose-v1"),
            20_000,
            deadline
        );
        usdc.approve(address(roomEscrow), 20_000);
        roomEscrow.fundRoom(roomId, 20_000);
        vm.stopPrank();

        vm.warp(deadline + 1);
        vm.prank(payer);
        roomEscrow.claimExpiredRoomRefund(roomId);

        assertEq(usdc.balanceOf(payer), 10_000_000);
        assertEq(uint256(roomEscrow.getRoom(roomId).status), uint256(SealedRoomEscrow.RoomStatus.Refunded));
    }
}
