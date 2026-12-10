# SealedRun contracts (Arc testnet)

- `AgentRegistry` — catalog agents with compose hash, publisher, fee bps, USDC price
- `RunEscrow` — pay-per-run USDC escrow; operator settle / refund

USDC ERC-20: `0x3600000000000000000000000000000000000000` (6 decimals).

```bash
forge test
ARC_PRIVATE_KEY=0x... forge script script/Deploy.s.sol:Deploy \
  --rpc-url https://rpc.testnet.arc.io --broadcast
```

Fund deployer from the [Circle faucet](https://faucet.circle.com/) (Arc Testnet).
