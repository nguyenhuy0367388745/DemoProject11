// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title MockUSD
 * @notice ERC-20 stablecoin used as the lending/repayment currency in the P2P lending demo.
 */
contract MockUSD is ERC20, Ownable {
    uint256 public constant MAX_FAUCET_AMOUNT = 10_000 * 1e18;

    event FaucetMinted(address indexed recipient, uint256 amount);
    event OwnerMinted(address indexed recipient, uint256 amount);

    error FaucetLimitExceeded(uint256 requested, uint256 limit);
    error ZeroAmount();

    constructor(address initialOwner) ERC20("Mock USD", "mUSD") Ownable(initialOwner) {}

    /**
     * @notice Allows the owner (deployer) to mint mUSD to an address for initial setup.
     */
    function mint(address to, uint256 amount) external onlyOwner {
        if (amount == 0) revert ZeroAmount();
        _mint(to, amount);
        emit OwnerMinted(to, amount);
    }

    /**
     * @notice Public faucet for local Ganache / MetaMask testing and live demo.
     */
    function faucet(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        if (amount > MAX_FAUCET_AMOUNT) {
            revert FaucetLimitExceeded(amount, MAX_FAUCET_AMOUNT);
        }
        _mint(msg.sender, amount);
        emit FaucetMinted(msg.sender, amount);
    }
}
