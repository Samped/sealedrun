// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "../interfaces/IERC20.sol";

/// @title SafeToken — Safe ERC-20 helpers with exact-amount delta verification & blacklist-safe transfer fallback
library SafeToken {
    error TokenTransferFailed();
    error FeeOnTransferUnsupported();

    function safeTransfer(IERC20 token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
    }

    /// @notice Non-reverting transfer for USDC blacklist / reverting-recipient resilience.
    function trySafeTransfer(IERC20 token, address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        return ok && (data.length == 0 || abi.decode(data, (bool)));
    }

    /// @notice Pulls tokens and asserts exact balance delta (guards against fee-on-transfer tokens).
    function safeTransferFromExact(IERC20 token, address from, address to, uint256 amount) internal {
        uint256 beforeBal = token.balanceOf(to);
        (bool ok, bytes memory data) = address(token)
            .call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
        uint256 afterBal = token.balanceOf(to);
        if (afterBal < beforeBal || afterBal - beforeBal != amount) {
            revert FeeOnTransferUnsupported();
        }
    }
}
