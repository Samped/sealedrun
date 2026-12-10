// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentRegistry} from "../src/AgentRegistry.sol";
import {RunEscrow} from "../src/RunEscrow.sol";
import {SealedRoomEscrow} from "../src/SealedRoomEscrow.sol";

contract Deploy is Script {
    address constant ARC_USDC = 0x3600000000000000000000000000000000000000;

    function run() external {
        uint256 pk = vm.envUint("ARC_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address treasury = vm.envOr("ARC_TREASURY", deployer);
        address operator = vm.envOr("ARC_OPERATOR", deployer);
        uint16 platformFeeBps = uint16(vm.envOr("PLATFORM_FEE_BPS", uint256(500))); // 5%

        vm.startBroadcast(pk);

        AgentRegistry registry = new AgentRegistry(deployer);
        RunEscrow escrow =
            new RunEscrow(deployer, operator, treasury, address(registry), ARC_USDC, platformFeeBps);
        SealedRoomEscrow roomEscrow =
            new SealedRoomEscrow(deployer, operator, treasury, ARC_USDC, platformFeeBps);

        bytes32 httpHash = keccak256(bytes("sha256:http_worker_v1_a1b2c3d4e5f6"));
        bytes32 chatHash = keccak256(bytes("sha256:chat_agent_v1_b2c3d4e5f6a7"));
        bytes32 hookHash = keccak256(bytes("sha256:webhook_stub_v1_c3d4e5f6a7b8"));

        // Tiered micro-USDC pricing by task hardness: $0.25 (hard), $0.02 (medium), $0.01 (light)
        uint256 httpId = registry.registerAgent(httpHash, treasury, 2000, 250_000, "HTTP worker");
        uint256 chatId = registry.registerAgent(chatHash, treasury, 2000, 20_000, "Chat agent");
        uint256 hookId = registry.registerAgent(hookHash, treasury, 1500, 10_000, "Webhook stub");

        vm.stopBroadcast();

        console2.log("AgentRegistry", address(registry));
        console2.log("RunEscrow", address(escrow));
        console2.log("SealedRoomEscrow", address(roomEscrow));
        console2.log("http_worker agentId", httpId);
        console2.log("chat_agent agentId", chatId);
        console2.log("webhook_stub agentId", hookId);
        console2.log("operator", operator);
        console2.log("treasury", treasury);
        console2.log("usdc", ARC_USDC);
    }
}
