require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      evmVersion: "paris",
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    ganache: {
      url: process.env.GANACHE_URL || "http://127.0.0.1:8545",
      chainId: Number(process.env.GANACHE_CHAIN_ID || 1337),
    },
    ganacheGui: {
      url: "http://127.0.0.1:7545",
      chainId: 1337,
    },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    noColors: Boolean(process.env.GAS_REPORT_FILE),
    outputFile: process.env.GAS_REPORT_FILE || undefined,
  },
};
