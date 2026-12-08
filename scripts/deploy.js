const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const signers = await hre.ethers.getSigners();
  const deployer = signers[0];

  console.log("Deploying contracts with account:", deployer.address);
  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Account ETH balance:", hre.ethers.formatEther(balance), "ETH");

  // 1. Deploy MockUSD stablecoin
  const MockUSD = await hre.ethers.getContractFactory("MockUSD");
  const mockUsd = await MockUSD.deploy(deployer.address);
  await mockUsd.waitForDeployment();
  const mockUsdAddress = await mockUsd.getAddress();
  console.log("MockUSD deployed to:", mockUsdAddress);

  // 2. Deploy CollateralP2PLending
  // Initial ETH price = $2,000 mUSD, Max LTV = 70% (7000 bps)
  const initialEthPriceUsd = hre.ethers.parseEther("2000");
  const initialMaxLtvBps = 7000;

  const Lending = await hre.ethers.getContractFactory("CollateralP2PLending");
  const lending = await Lending.deploy(
    mockUsdAddress,
    initialEthPriceUsd,
    initialMaxLtvBps,
    deployer.address
  );
  await lending.waitForDeployment();
  const lendingAddress = await lending.getAddress();
  console.log("CollateralP2PLending deployed to:", lendingAddress);

  // 3. Seed first 4 accounts with initial mUSD for demo convenience
  const seedAmount = hre.ethers.parseEther("5000");
  const seedCount = Math.min(signers.length, 4);
  for (let i = 0; i < seedCount; i++) {
    const tx = await mockUsd.mint(signers[i].address, seedAmount);
    await tx.wait();
    console.log(`Minted 5000 mUSD to ${signers[i].address}`);
  }

  // 4. Export deployment metadata & ABIs for frontend
  const mockUsdArtifact = await hre.artifacts.readArtifact("MockUSD");
  const lendingArtifact = await hre.artifacts.readArtifact("CollateralP2PLending");
  const network = await hre.ethers.provider.getNetwork();

  const deploymentData = {
    networkName: hre.network.name,
    chainId: Number(network.chainId),
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    contracts: {
      MockUSD: {
        address: mockUsdAddress,
        abi: mockUsdArtifact.abi,
      },
      CollateralP2PLending: {
        address: lendingAddress,
        abi: lendingArtifact.abi,
      },
    },
  };

  const frontendContractsDir = path.join(__dirname, "..", "frontend", "src", "contracts");
  fs.mkdirSync(frontendContractsDir, { recursive: true });
  fs.writeFileSync(
    path.join(frontendContractsDir, "deployment.json"),
    JSON.stringify(deploymentData, null, 2)
  );
  console.log("Saved frontend deployment config to:", path.join(frontendContractsDir, "deployment.json"));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
