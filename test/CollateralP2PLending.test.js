const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("CollateralP2PLending", function () {
  const INITIAL_ETH_PRICE = ethers.parseEther("2000"); // 1 ETH = 2000 mUSD
  const INITIAL_MAX_LTV_BPS = 7000; // 70%
  const ONE_ETH = ethers.parseEther("1");
  const PRINCIPAL_1000 = ethers.parseEther("1000");
  const INTEREST_500_BPS = 500; // 5%
  const DURATION_1_DAY = 86400; // 1 day

  async function deployFixture() {
    const [owner, borrower, lender, outsider] = await ethers.getSigners();

    const MockUSD = await ethers.getContractFactory("MockUSD");
    const mockUsd = await MockUSD.deploy(owner.address);
    await mockUsd.waitForDeployment();

    const Lending = await ethers.getContractFactory("CollateralP2PLending");
    const lending = await Lending.deploy(
      await mockUsd.getAddress(),
      INITIAL_ETH_PRICE,
      INITIAL_MAX_LTV_BPS,
      owner.address
    );
    await lending.waitForDeployment();

    // Mint mUSD to lender and borrower (for interest repayment)
    await mockUsd.mint(lender.address, ethers.parseEther("10000"));
    await mockUsd.mint(borrower.address, ethers.parseEther("1000"));

    return { mockUsd, lending, owner, borrower, lender, outsider };
  }

  describe("Deployment & Configuration", function () {
    it("sets initial lending token, ETH price, max LTV, and owner", async function () {
      const { mockUsd, lending, owner } = await deployFixture();
      expect(await lending.lendingToken()).to.equal(await mockUsd.getAddress());
      expect(await lending.ethPriceUsd()).to.equal(INITIAL_ETH_PRICE);
      expect(await lending.maxLtvBps()).to.equal(INITIAL_MAX_LTV_BPS);
      expect(await lending.owner()).to.equal(owner.address);
      expect(await lending.nextLoanId()).to.equal(0);
    });

    it("calculates max borrowable correctly based on LTV rule", async function () {
      const { lending } = await deployFixture();
      // 1 ETH * $2000 * 70% = $1400 mUSD
      expect(await lending.getMaxBorrowable(ONE_ETH)).to.equal(
        ethers.parseEther("1400")
      );
      expect(await lending.getCollateralValueUsd(ONE_ETH)).to.equal(
        ethers.parseEther("2000")
      );
    });
  });

  describe("Main Functions (Happy Paths)", function () {
    it("creates a loan request by locking ETH collateral and emits LoanRequested", async function () {
      const { lending, borrower } = await deployFixture();

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
            value: ONE_ETH,
          })
      )
        .to.emit(lending, "LoanRequested")
        .withArgs(
          0,
          borrower.address,
          ONE_ETH,
          PRINCIPAL_1000,
          INTEREST_500_BPS,
          DURATION_1_DAY
        );

      const loan = await lending.getLoan(0);
      expect(loan.borrower).to.equal(borrower.address);
      expect(loan.collateralAmount).to.equal(ONE_ETH);
      expect(loan.principal).to.equal(PRINCIPAL_1000);
      expect(loan.interestBps).to.equal(INTEREST_500_BPS);
      expect(loan.duration).to.equal(DURATION_1_DAY);
      expect(loan.status).to.equal(0); // Requested
      expect(
        await ethers.provider.getBalance(await lending.getAddress())
      ).to.equal(ONE_ETH);
    });

    it("allows borrower to cancel an unfunded loan request and reclaim ETH", async function () {
      const { lending, borrower } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await expect(lending.connect(borrower).cancelLoanRequest(0))
        .to.emit(lending, "LoanCancelled")
        .withArgs(0, borrower.address, ONE_ETH);

      const loan = await lending.getLoan(0);
      expect(loan.status).to.equal(4); // Cancelled
      expect(
        await ethers.provider.getBalance(await lending.getAddress())
      ).to.equal(0);
    });

    it("allows lender to fund a loan and transfers principal to borrower", async function () {
      const { mockUsd, lending, borrower, lender } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      const borrowerBefore = await mockUsd.balanceOf(borrower.address);
      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);

      const tx = await lending.connect(lender).fundLoan(0);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt.blockNumber);

      await expect(tx)
        .to.emit(lending, "LoanFunded")
        .withArgs(
          0,
          lender.address,
          borrower.address,
          PRINCIPAL_1000,
          block.timestamp,
          block.timestamp + DURATION_1_DAY
        );

      const borrowerAfter = await mockUsd.balanceOf(borrower.address);
      expect(borrowerAfter - borrowerBefore).to.equal(PRINCIPAL_1000);

      const loan = await lending.getLoan(0);
      expect(loan.lender).to.equal(lender.address);
      expect(loan.status).to.equal(1); // Funded
    });

    it("repays principal + interest before deadline and unlocks ETH collateral", async function () {
      const { mockUsd, lending, borrower, lender } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      // 5% of 1000 = 50 mUSD interest => total 1050 mUSD
      const [, interest, total] = await lending.getRepaymentAmount(0);
      expect(interest).to.equal(ethers.parseEther("50"));
      expect(total).to.equal(ethers.parseEther("1050"));

      const lenderBefore = await mockUsd.balanceOf(lender.address);
      await mockUsd.connect(borrower).approve(await lending.getAddress(), total);

      await expect(lending.connect(borrower).repayLoan(0))
        .to.emit(lending, "LoanRepaid")
        .withArgs(
          0,
          borrower.address,
          lender.address,
          PRINCIPAL_1000,
          interest,
          ONE_ETH
        );

      const lenderAfter = await mockUsd.balanceOf(lender.address);
      expect(lenderAfter - lenderBefore).to.equal(total);

      const loan = await lending.getLoan(0);
      expect(loan.status).to.equal(2); // Repaid
      expect(
        await ethers.provider.getBalance(await lending.getAddress())
      ).to.equal(0);
    });

    it("allows lender to claim ETH collateral if borrower misses the deadline", async function () {
      const { mockUsd, lending, borrower, lender } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      // Advance EVM clock past the 1-day deadline
      await time.increase(DURATION_1_DAY + 1);

      const lenderEthBefore = await ethers.provider.getBalance(lender.address);
      const tx = await lending.connect(lender).claimCollateral(0);
      const receipt = await tx.wait();
      const gasCost = receipt.gasUsed * receipt.gasPrice;
      const lenderEthAfter = await ethers.provider.getBalance(lender.address);

      await expect(tx)
        .to.emit(lending, "CollateralClaimed")
        .withArgs(0, lender.address, borrower.address, ONE_ETH);

      expect(lenderEthAfter + gasCost - lenderEthBefore).to.equal(ONE_ETH);

      const loan = await lending.getLoan(0);
      expect(loan.status).to.equal(3); // Defaulted
    });

    it("allows owner to update ETH price, max LTV, and pause state", async function () {
      const { lending, owner } = await deployFixture();
      const newPrice = ethers.parseEther("2500");

      await expect(lending.connect(owner).setEthPriceUsd(newPrice))
        .to.emit(lending, "EthPriceUpdated")
        .withArgs(INITIAL_ETH_PRICE, newPrice);

      await expect(lending.connect(owner).setMaxLtvBps(7500))
        .to.emit(lending, "MaxLtvUpdated")
        .withArgs(INITIAL_MAX_LTV_BPS, 7500);

      await lending.connect(owner).pause();
      expect(await lending.paused()).to.equal(true);
      await lending.connect(owner).unpause();
      expect(await lending.paused()).to.equal(false);
    });
  });

  describe("Failure Cases (Require / Revert Checks)", function () {
    it("reverts when requested loan exceeds LTV rule", async function () {
      const { lending, borrower } = await deployFixture();
      // 1 ETH = $2000, max 70% LTV = $1400. Requesting $1500 must revert.
      const excessivePrincipal = ethers.parseEther("1500");
      const maxAllowed = ethers.parseEther("1400");

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(excessivePrincipal, INTEREST_500_BPS, DURATION_1_DAY, {
            value: ONE_ETH,
          })
      )
        .to.be.revertedWithCustomError(lending, "LTVExceeded")
        .withArgs(excessivePrincipal, maxAllowed);
    });

    it("reverts when collateral or principal is zero", async function () {
      const { lending, borrower } = await deployFixture();

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
            value: 0,
          })
      ).to.be.revertedWithCustomError(lending, "ZeroAmount");

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(0, INTEREST_500_BPS, DURATION_1_DAY, {
            value: ONE_ETH,
          })
      ).to.be.revertedWithCustomError(lending, "ZeroAmount");
    });

    it("reverts when duration or interest rate is out of valid bounds", async function () {
      const { lending, borrower } = await deployFixture();

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, 10, {
            value: ONE_ETH,
          })
      ).to.be.revertedWithCustomError(lending, "InvalidDuration");

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(PRINCIPAL_1000, 6000, DURATION_1_DAY, {
            value: ONE_ETH,
          })
      ).to.be.revertedWithCustomError(lending, "InterestTooHigh");
    });

    it("reverts when borrower attempts to fund their own loan", async function () {
      const { mockUsd, lending, borrower } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(borrower)
        .approve(await lending.getAddress(), PRINCIPAL_1000);

      await expect(
        lending.connect(borrower).fundLoan(0)
      ).to.be.revertedWithCustomError(lending, "SelfFundingNotAllowed");
    });

    it("reverts when a non-borrower attempts to cancel or repay a loan", async function () {
      const { mockUsd, lending, borrower, lender, outsider } =
        await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await expect(
        lending.connect(outsider).cancelLoanRequest(0)
      ).to.be.revertedWithCustomError(lending, "Unauthorized");

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      await expect(
        lending.connect(outsider).repayLoan(0)
      ).to.be.revertedWithCustomError(lending, "Unauthorized");
    });

    it("reverts when borrower attempts to repay after deadline has passed", async function () {
      const { mockUsd, lending, borrower, lender } = await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      await time.increase(DURATION_1_DAY + 5);

      await mockUsd
        .connect(borrower)
        .approve(await lending.getAddress(), ethers.parseEther("1050"));

      await expect(
        lending.connect(borrower).repayLoan(0)
      ).to.be.revertedWithCustomError(lending, "DeadlineExpired");
    });

    it("reverts when lender claims collateral before deadline or non-lender tries to claim", async function () {
      const { mockUsd, lending, borrower, lender, outsider } =
        await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      await expect(
        lending.connect(lender).claimCollateral(0)
      ).to.be.revertedWithCustomError(lending, "DeadlineNotReached");

      await time.increase(DURATION_1_DAY + 5);

      await expect(
        lending.connect(outsider).claimCollateral(0)
      ).to.be.revertedWithCustomError(lending, "Unauthorized");
    });

    it("reverts when non-owner attempts to call admin functions or contract is paused", async function () {
      const { lending, owner, borrower, outsider } = await deployFixture();

      await expect(
        lending.connect(outsider).setEthPriceUsd(ethers.parseEther("2500"))
      ).to.be.revertedWithCustomError(lending, "OwnableUnauthorizedAccount");

      await expect(
        lending.connect(outsider).setMaxLtvBps(7500)
      ).to.be.revertedWithCustomError(lending, "OwnableUnauthorizedAccount");

      await lending.connect(owner).pause();

      await expect(
        lending
          .connect(borrower)
          .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
            value: ONE_ETH,
          })
      ).to.be.revertedWithCustomError(lending, "EnforcedPause");
    });

    it("reverts when funding an already funded or cancelled loan", async function () {
      const { mockUsd, lending, borrower, lender, outsider } =
        await deployFixture();

      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(0);

      await expect(
        lending.connect(outsider).fundLoan(0)
      ).to.be.revertedWithCustomError(lending, "InvalidLoanStatus");
    });
  });

  describe("Gas Cost Measurement", function () {
    it("measures and logs gas costs for all main operations", async function () {
      const { mockUsd, lending, owner, borrower, lender } = await deployFixture();

      const txReq1 = await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });
      const rReq1 = await txReq1.wait();

      const txCancel = await lending.connect(borrower).cancelLoanRequest(0);
      const rCancel = await txCancel.wait();

      const txReq2 = await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });
      const rReq2 = await txReq2.wait();

      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      const txFund = await lending.connect(lender).fundLoan(1);
      const rFund = await txFund.wait();

      await mockUsd
        .connect(borrower)
        .approve(await lending.getAddress(), ethers.parseEther("1050"));
      const txRepay = await lending.connect(borrower).repayLoan(1);
      const rRepay = await txRepay.wait();

      // Create & default a loan to measure claimCollateral
      await lending
        .connect(borrower)
        .createLoanRequest(PRINCIPAL_1000, INTEREST_500_BPS, DURATION_1_DAY, {
          value: ONE_ETH,
        });
      await mockUsd
        .connect(lender)
        .approve(await lending.getAddress(), PRINCIPAL_1000);
      await lending.connect(lender).fundLoan(2);
      await time.increase(DURATION_1_DAY + 1);
      const txClaim = await lending.connect(lender).claimCollateral(2);
      const rClaim = await txClaim.wait();

      const txPrice = await lending
        .connect(owner)
        .setEthPriceUsd(ethers.parseEther("2100"));
      const rPrice = await txPrice.wait();

      console.log("\n    === Measured Function Gas Costs ===");
      console.log(`    createLoanRequest (1st): ${rReq1.gasUsed.toString()} gas`);
      console.log(`    createLoanRequest (2nd): ${rReq2.gasUsed.toString()} gas`);
      console.log(`    cancelLoanRequest:       ${rCancel.gasUsed.toString()} gas`);
      console.log(`    fundLoan:                ${rFund.gasUsed.toString()} gas`);
      console.log(`    repayLoan:               ${rRepay.gasUsed.toString()} gas`);
      console.log(`    claimCollateral:         ${rClaim.gasUsed.toString()} gas`);
      console.log(`    setEthPriceUsd:          ${rPrice.gasUsed.toString()} gas\n`);

      expect(rReq1.gasUsed).to.be.greaterThan(0n);
      expect(rFund.gasUsed).to.be.greaterThan(0n);
      expect(rRepay.gasUsed).to.be.greaterThan(0n);
      expect(rClaim.gasUsed).to.be.greaterThan(0n);
    });
  });
});
