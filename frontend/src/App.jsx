import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";
import deployment from "./contracts/deployment.json";

const STATUS_NAMES = ["Requested", "Funded", "Repaid", "Defaulted", "Cancelled"];

const shorten = (addr) =>
  addr && addr !== ethers.ZeroAddress
    ? `${addr.slice(0, 6)}...${addr.slice(-4)}`
    : "-";

const formatDuration = (sec) => {
  const s = Number(sec);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
};

const formatCountdown = (deadline, nowSec) => {
  const diff = Number(deadline) - nowSec;
  if (diff <= 0) {
    return { overdue: true, label: `Overdue by ${formatDuration(Math.abs(diff))}` };
  }
  return { overdue: false, label: `${formatDuration(diff)} left` };
};

export default function App() {
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(null);
  const [ethBalance, setEthBalance] = useState("0");
  const [musdBalance, setMusdBalance] = useState("0");

  const [ethPriceUsd, setEthPriceUsd] = useState(2000n * 10n ** 18n);
  const [maxLtvBps, setMaxLtvBps] = useState(7000);
  const [ownerAddress, setOwnerAddress] = useState("");
  const [isPaused, setIsPaused] = useState(false);

  const [loans, setLoans] = useState([]);
  const [events, setEvents] = useState([]);
  const [activeTab, setActiveTab] = useState("marketplace");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [nowSec, setNowSec] = useState(Math.floor(Date.now() / 1000));

  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);

  // Borrow form state
  const [collateralEth, setCollateralEth] = useState("1");
  const [principalUsd, setPrincipalUsd] = useState("1000");
  const [interestPct, setInterestPct] = useState("5");
  const [durationSec, setDurationSec] = useState("120");

  // Admin form state
  const [newEthPrice, setNewEthPrice] = useState("2000");
  const [newMaxLtvPct, setNewMaxLtvPct] = useState("70");

  const expectedChainId = deployment.chainId || 1337;
  const lendingAddress = deployment.contracts?.CollateralP2PLending?.address || "";
  const musdAddress = deployment.contracts?.MockUSD?.address || "";
  const isConfigured = Boolean(lendingAddress && musdAddress);

  const parseError = useCallback((err) => {
    try {
      const iface = new ethers.Interface(
        deployment.contracts.CollateralP2PLending.abi
      );
      const data = err?.data || err?.info?.error?.data;
      if (data) {
        const parsed = iface.parseError(data);
        if (parsed) {
          return `Contract reverted: ${parsed.name}(${parsed.args.join(", ")})`;
        }
      }
    } catch {
      // fallback below
    }
    return err?.shortMessage || err?.reason || err?.message || "Transaction failed";
  }, []);

  const getContracts = useCallback(async (needSigner = false) => {
    if (!window.ethereum) {
      throw new Error("MetaMask is not installed. Please install MetaMask extension.");
    }
    const provider = new ethers.BrowserProvider(window.ethereum);
    const runner = needSigner ? await provider.getSigner() : provider;
    const lending = new ethers.Contract(
      lendingAddress,
      deployment.contracts.CollateralP2PLending.abi,
      runner
    );
    const musd = new ethers.Contract(
      musdAddress,
      deployment.contracts.MockUSD.abi,
      runner
    );
    return { provider, runner, lending, musd };
  }, [lendingAddress, musdAddress]);

  const loadData = useCallback(async () => {
    if (!window.ethereum || !isConfigured) return;
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      const net = await provider.getNetwork();
      const currentChain = Number(net.chainId);
      setChainId(currentChain);

      const accounts = await provider.listAccounts();
      const activeAcc = accounts[0]?.address || "";
      setAccount(activeAcc);

      if (currentChain !== expectedChainId) return;

      const { lending, musd } = await getContracts(false);
      const [price, ltv, owner, paused, allLoans] = await Promise.all([
        lending.ethPriceUsd(),
        lending.maxLtvBps(),
        lending.owner(),
        lending.paused(),
        lending.getAllLoans(),
      ]);

      setEthPriceUsd(price);
      setMaxLtvBps(Number(ltv));
      setOwnerAddress(owner);
      setIsPaused(paused);

      const formattedLoans = allLoans.map((l, idx) => ({
        id: idx,
        borrower: l.borrower,
        collateralAmount: l.collateralAmount,
        lender: l.lender,
        status: Number(l.status),
        interestBps: Number(l.interestBps),
        duration: Number(l.duration),
        principal: l.principal,
        fundedAt: Number(l.fundedAt),
        deadline: Number(l.deadline),
      }));
      setLoans(formattedLoans.reverse());

      if (activeAcc) {
        const [ethBal, tokenBal] = await Promise.all([
          provider.getBalance(activeAcc),
          musd.balanceOf(activeAcc),
        ]);
        setEthBalance(ethers.formatEther(ethBal));
        setMusdBalance(ethers.formatEther(tokenBal));
      }

      // Fetch recent events
      const latestBlock = await provider.getBlockNumber();
      const fromBlock = Math.max(0, latestBlock - 5000);
      const logs = await lending.queryFilter("*", fromBlock, latestBlock);
      const parsedLogs = logs
        .slice(-20)
        .reverse()
        .map((log, i) => ({
          key: `${log.transactionHash}-${i}`,
          name: log.fragment?.name || "Event",
          blockNumber: log.blockNumber,
          args: log.args
            ? Object.entries(log.args.toObject ? log.args.toObject() : {})
                .map(([k, v]) => `${k}: ${typeof v === "bigint" && v > 10n ** 12n ? Number(ethers.formatEther(v)).toFixed(2) : v.toString()}`)
                .join(" | ")
            : "",
        }));
      setEvents(parsedLogs);
    } catch (err) {
      console.error("Failed loading state:", err);
    }
  }, [expectedChainId, getContracts, isConfigured]);

  useEffect(() => {
    loadData();
    if (!window.ethereum) return;
    const onAccounts = () => loadData();
    const onChain = () => loadData();
    window.ethereum.on("accountsChanged", onAccounts);
    window.ethereum.on("chainChanged", onChain);
    return () => {
      window.ethereum.removeListener("accountsChanged", onAccounts);
      window.ethereum.removeListener("chainChanged", onChain);
    };
  }, [loadData]);

  // Live 1-second timer for deadline countdowns
  useEffect(() => {
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  const connectWallet = async () => {
    try {
      if (!window.ethereum) {
        setBanner({ type: "error", text: "MetaMask not detected in browser." });
        return;
      }
      await window.ethereum.request({ method: "eth_requestAccounts" });
      await loadData();
      setBanner({ type: "success", text: "Wallet connected!" });
    } catch (err) {
      setBanner({ type: "error", text: parseError(err) });
    }
  };

  const switchToGanache = async () => {
    const hexChainId = "0x" + expectedChainId.toString(16);
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: hexChainId }],
      });
    } catch (switchErr) {
      if (switchErr.code === 4902) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hexChainId,
              chainName: "Ganache Local",
              rpcUrls: ["http://127.0.0.1:8545", "http://127.0.0.1:7545"],
              nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
            },
          ],
        });
      }
    }
    await loadData();
  };

  const runTx = async (label, action) => {
    setBusy(true);
    setBanner({ type: "info", text: `${label}: Waiting for MetaMask confirmation...` });
    try {
      await action();
      await loadData();
      setBanner({ type: "success", text: `${label} succeeded!` });
    } catch (err) {
      setBanner({ type: "error", text: `${label} failed — ${parseError(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleFaucet = () =>
    runTx("Faucet Mint 5,000 mUSD", async () => {
      const { musd } = await getContracts(true);
      const tx = await musd.faucet(ethers.parseEther("5000"));
      await tx.wait();
    });

  const handleCreateLoan = (e) => {
    e.preventDefault();
    runTx("Create Loan Request", async () => {
      const { lending } = await getContracts(true);
      const colWei = ethers.parseEther(collateralEth || "0");
      const prinWei = ethers.parseEther(principalUsd || "0");
      const interestBps = Math.round(Number(interestPct) * 100);
      const dur = BigInt(durationSec);
      const tx = await lending.createLoanRequest(prinWei, interestBps, dur, {
        value: colWei,
      });
      await tx.wait();
      setActiveTab("marketplace");
    });
  };

  const handleFundLoan = (loan) =>
    runTx(`Fund Loan #${loan.id}`, async () => {
      const { lending, musd } = await getContracts(true);
      const allowance = await musd.allowance(account, lendingAddress);
      if (allowance < loan.principal) {
        setBanner({ type: "info", text: "Step 1/2: Approving mUSD transfer..." });
        const appTx = await musd.approve(lendingAddress, loan.principal);
        await appTx.wait();
      }
      setBanner({ type: "info", text: "Step 2/2: Funding loan on-chain..." });
      const tx = await lending.fundLoan(loan.id);
      await tx.wait();
    });

  const handleRepayLoan = (loan) =>
    runTx(`Repay Loan #${loan.id}`, async () => {
      const { lending, musd } = await getContracts(true);
      const [, , total] = await lending.getRepaymentAmount(loan.id);
      const allowance = await musd.allowance(account, lendingAddress);
      if (allowance < total) {
        setBanner({ type: "info", text: "Step 1/2: Approving mUSD repayment..." });
        const appTx = await musd.approve(lendingAddress, total);
        await appTx.wait();
      }
      setBanner({ type: "info", text: "Step 2/2: Repaying loan & unlocking ETH..." });
      const tx = await lending.repayLoan(loan.id);
      await tx.wait();
    });

  const handleCancelLoan = (loanId) =>
    runTx(`Cancel Loan #${loanId}`, async () => {
      const { lending } = await getContracts(true);
      const tx = await lending.cancelLoanRequest(loanId);
      await tx.wait();
    });

  const handleClaimCollateral = (loanId) =>
    runTx(`Claim Collateral #${loanId}`, async () => {
      const { lending } = await getContracts(true);
      const tx = await lending.claimCollateral(loanId);
      await tx.wait();
    });

  const handleUpdateEthPrice = (e) => {
    e.preventDefault();
    runTx("Update ETH/USD Price", async () => {
      const { lending } = await getContracts(true);
      const tx = await lending.setEthPriceUsd(ethers.parseEther(newEthPrice));
      await tx.wait();
    });
  };

  const handleUpdateMaxLtv = (e) => {
    e.preventDefault();
    runTx("Update Max LTV", async () => {
      const { lending } = await getContracts(true);
      const tx = await lending.setMaxLtvBps(Math.round(Number(newMaxLtvPct) * 100));
      await tx.wait();
    });
  };

  const handleTogglePause = () =>
    runTx(isPaused ? "Unpause Protocol" : "Pause Protocol", async () => {
      const { lending } = await getContracts(true);
      const tx = isPaused ? await lending.unpause() : await lending.pause();
      await tx.wait();
    });

  // Live LTV Preview calculations
  const ltvPreview = useMemo(() => {
    const col = Number(collateralEth) || 0;
    const prin = Number(principalUsd) || 0;
    const price = Number(ethers.formatEther(ethPriceUsd));
    const colUsd = col * price;
    const maxLoan = (colUsd * maxLtvBps) / 10000;
    const actualLtv = colUsd > 0 ? (prin / colUsd) * 100 : 0;
    const exceeded = prin > maxLoan && prin > 0;
    return { colUsd, maxLoan, actualLtv, exceeded, price };
  }, [collateralEth, principalUsd, ethPriceUsd, maxLtvBps]);

  const isOwner =
    account && ownerAddress && account.toLowerCase() === ownerAddress.toLowerCase();

  const displayedLoans = useMemo(() => {
    return loans.filter((l) => {
      if (activeTab === "my") {
        const me = account.toLowerCase();
        if (l.borrower.toLowerCase() !== me && l.lender.toLowerCase() !== me) {
          return false;
        }
      }
      if (statusFilter !== "ALL" && STATUS_NAMES[l.status] !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [loans, activeTab, statusFilter, account]);

  return (
    <div className="app-container">
      <header className="header">
        <div className="brand">
          <h1>CollateralVault P2P Lending</h1>
          <p>ETH-Collateralized Peer-to-Peer Stablecoin Loans (Ganache + MetaMask)</p>
        </div>
        <div className="wallet-bar">
          {account ? (
            <>
              <span className="pill">
                {Number(ethBalance).toFixed(3)} ETH | {Number(musdBalance).toFixed(1)} mUSD
              </span>
              <span className={`pill ${isOwner ? "pill-owner" : ""}`}>
                {shorten(account)} {isOwner ? "(Owner)" : ""}
              </span>
              <button className="btn btn-secondary" onClick={handleFaucet} disabled={busy}>
                +5,000 mUSD Faucet
              </button>
            </>
          ) : (
            <button className="btn" onClick={connectWallet}>
              Connect MetaMask
            </button>
          )}
        </div>
      </header>

      {!isConfigured && (
        <div className="alert alert-warning">
          <span>
            Contracts are not deployed yet. Run <code>npm run deploy:ganache</code> first, then refresh.
          </span>
        </div>
      )}

      {account && chainId && chainId !== expectedChainId && (
        <div className="alert alert-warning">
          <span>
            Wrong network (Chain ID {chainId}). Switch MetaMask to Ganache (Chain ID {expectedChainId}).
          </span>
          <button className="btn btn-warning" onClick={switchToGanache}>
            Switch to Ganache
          </button>
        </div>
      )}

      {banner && (
        <div className={`alert alert-${banner.type}`}>
          <span>{banner.text}</span>
          <button
            className="preset-btn"
            onClick={() => setBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">ETH Reference Price</div>
          <div className="stat-value">${ltvPreview.price.toLocaleString()}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Max LTV Rule</div>
          <div className="stat-value">{(maxLtvBps / 100).toFixed(1)}%</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Loans Created</div>
          <div className="stat-value">{loans.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Protocol State</div>
          <div className="stat-value" style={{ color: isPaused ? "#ef4444" : "#10b981" }}>
            {isPaused ? "PAUSED" : "ACTIVE"}
          </div>
        </div>
      </div>

      <div className="tabs">
        <button
          className={`tab ${activeTab === "marketplace" ? "active" : ""}`}
          onClick={() => setActiveTab("marketplace")}
        >
          Loan Marketplace
        </button>
        <button
          className={`tab ${activeTab === "borrow" ? "active" : ""}`}
          onClick={() => setActiveTab("borrow")}
        >
          Request Loan (Borrow)
        </button>
        <button
          className={`tab ${activeTab === "my" ? "active" : ""}`}
          onClick={() => setActiveTab("my")}
        >
          My Loans
        </button>
        <button
          className={`tab ${activeTab === "admin" ? "active" : ""}`}
          onClick={() => setActiveTab("admin")}
        >
          Admin & Oracle
        </button>
      </div>

      {activeTab === "borrow" && (
        <div className="card">
          <h2>Create Collateralized Loan Request</h2>
          <form onSubmit={handleCreateLoan}>
            <div className="form-grid">
              <div className="form-group">
                <label>ETH Collateral to Lock</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={collateralEth}
                  onChange={(e) => setCollateralEth(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label>Loan Principal (mUSD)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={principalUsd}
                  onChange={(e) => setPrincipalUsd(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label>Term Interest Rate (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={interestPct}
                  onChange={(e) => setInterestPct(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label>Duration (Seconds)</label>
                <input
                  type="number"
                  min="60"
                  value={durationSec}
                  onChange={(e) => setDurationSec(e.target.value)}
                  required
                />
                <div className="preset-row">
                  <button type="button" className="preset-btn" onClick={() => setDurationSec("60")}>
                    60s (Quick Demo)
                  </button>
                  <button type="button" className="preset-btn" onClick={() => setDurationSec("300")}>
                    5m
                  </button>
                  <button type="button" className="preset-btn" onClick={() => setDurationSec("86400")}>
                    1 Day
                  </button>
                </div>
              </div>
            </div>

            <div className="ltv-box">
              <div className="loan-row">
                <span>Collateral Value: <strong>${ltvPreview.colUsd.toFixed(2)}</strong></span>
                <span>Max Borrowable ({(maxLtvBps / 100).toFixed(0)}% LTV): <strong>{ltvPreview.maxLoan.toFixed(2)} mUSD</strong></span>
              </div>
              <div className="ltv-bar-bg">
                <div
                  className="ltv-bar-fill"
                  style={{
                    width: `${Math.min(100, ltvPreview.actualLtv)}%`,
                    backgroundColor: ltvPreview.exceeded ? "#ef4444" : "#10b981",
                  }}
                />
              </div>
              <div className="loan-row">
                <span>
                  Requested LTV:{" "}
                  <strong style={{ color: ltvPreview.exceeded ? "#ef4444" : "#10b981" }}>
                    {ltvPreview.actualLtv.toFixed(1)}%
                  </strong>
                </span>
                {ltvPreview.exceeded && (
                  <span style={{ color: "#ef4444", fontWeight: 600 }}>
                    Exceeds Max LTV! Smart contract will revert if submitted.
                  </span>
                )}
              </div>
            </div>

            <button className="btn" type="submit" disabled={busy || !account}>
              Lock {collateralEth || 0} ETH & Request {principalUsd || 0} mUSD
            </button>
          </form>
        </div>
      )}

      {(activeTab === "marketplace" || activeTab === "my") && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
            <h2>{activeTab === "my" ? "My Borrowing & Lending Positions" : "Open & Historical Loans"}</h2>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)", padding: "7px 12px", borderRadius: 8 }}
              >
                <option value="ALL">All Statuses</option>
                {STATUS_NAMES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <button className="btn btn-secondary" onClick={loadData}>Refresh</button>
            </div>
          </div>

          {displayedLoans.length === 0 ? (
            <div className="card">
              <p style={{ color: "var(--muted)" }}>No loans match this view yet. Go to "Request Loan (Borrow)" to create one!</p>
            </div>
          ) : (
            <div className="loans-grid">
              {displayedLoans.map((loan) => {
                const statusName = STATUS_NAMES[loan.status];
                const colEth = ethers.formatEther(loan.collateralAmount);
                const prinMusd = ethers.formatEther(loan.principal);
                const interestAmt = (loan.principal * BigInt(loan.interestBps)) / 10000n;
                const totalRepay = ethers.formatEther(loan.principal + interestAmt);
                const colUsd = Number(colEth) * ltvPreview.price;
                const loanLtv = colUsd > 0 ? (Number(prinMusd) / colUsd) * 100 : 0;

                const isBorrower = account && loan.borrower.toLowerCase() === account.toLowerCase();
                const isLender = account && loan.lender.toLowerCase() === account.toLowerCase();
                const countdown = loan.status === 1 ? formatCountdown(loan.deadline, nowSec) : null;

                return (
                  <div className="loan-card" key={loan.id}>
                    <div>
                      <div className="loan-header" style={{ marginBottom: 12 }}>
                        <strong>Loan #{loan.id}</strong>
                        <span className={`badge badge-${statusName}`}>{statusName}</span>
                      </div>
                      <div className="loan-rows">
                        <div className="loan-row">
                          <span>Borrower</span>
                          <span>{shorten(loan.borrower)} {isBorrower ? "(You)" : ""}</span>
                        </div>
                        <div className="loan-row">
                          <span>Lender</span>
                          <span>{shorten(loan.lender)} {isLender ? "(You)" : ""}</span>
                        </div>
                        <div className="loan-row">
                          <span>Collateral Locked</span>
                          <strong>{colEth} ETH (${colUsd.toFixed(0)})</strong>
                        </div>
                        <div className="loan-row">
                          <span>Principal / LTV</span>
                          <strong>{prinMusd} mUSD ({loanLtv.toFixed(1)}%)</strong>
                        </div>
                        <div className="loan-row">
                          <span>Interest ({(loan.interestBps / 100).toFixed(1)}%)</span>
                          <span>{ethers.formatEther(interestAmt)} mUSD</span>
                        </div>
                        <div className="loan-row">
                          <span>Total Repayment</span>
                          <strong>{totalRepay} mUSD</strong>
                        </div>
                        <div className="loan-row">
                          <span>Duration / Deadline</span>
                          <span>
                            {loan.status === 1 && countdown ? (
                              <strong style={{ color: countdown.overdue ? "#f87171" : "#fbbf24" }}>
                                {countdown.label}
                              </strong>
                            ) : (
                              formatDuration(loan.duration)
                            )}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {loan.status === 0 && !isBorrower && (
                        <button className="btn btn-success" style={{ flex: 1 }} disabled={busy || !account} onClick={() => handleFundLoan(loan)}>
                          Approve & Fund ({prinMusd} mUSD)
                        </button>
                      )}
                      {loan.status === 0 && isBorrower && (
                        <button className="btn btn-secondary" style={{ flex: 1 }} disabled={busy} onClick={() => handleCancelLoan(loan.id)}>
                          Cancel & Reclaim ETH
                        </button>
                      )}
                      {loan.status === 1 && isBorrower && !countdown?.overdue && (
                        <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={() => handleRepayLoan(loan)}>
                          Approve & Repay ({totalRepay} mUSD)
                        </button>
                      )}
                      {loan.status === 1 && isLender && countdown?.overdue && (
                        <button className="btn btn-danger" style={{ flex: 1 }} disabled={busy} onClick={() => handleClaimCollateral(loan.id)}>
                          Claim {colEth} ETH Collateral
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === "admin" && (
        <div className="card">
          <h2>Owner Access Control & Oracle Settings</h2>
          <p style={{ color: "var(--muted)", marginBottom: 16, fontSize: "0.9rem" }}>
            Contract Owner: <code>{ownerAddress || "Not connected"}</code>{" "}
            {!isOwner && "(Connect with the deployer account in MetaMask to modify parameters)"}
          </p>
          <div className="form-grid">
            <form onSubmit={handleUpdateEthPrice} className="form-group">
              <label>Update ETH/USD Price (mUSD per 1 ETH)</label>
              <input
                type="number"
                step="1"
                min="1"
                value={newEthPrice}
                onChange={(e) => setNewEthPrice(e.target.value)}
              />
              <button className="btn" type="submit" disabled={busy || !isOwner}>
                Set ETH Price
              </button>
            </form>

            <form onSubmit={handleUpdateMaxLtv} className="form-group">
              <label>Update Max LTV (%) — Hard Cap 90%</label>
              <input
                type="number"
                step="1"
                min="1"
                max="90"
                value={newMaxLtvPct}
                onChange={(e) => setNewMaxLtvPct(e.target.value)}
              />
              <button className="btn" type="submit" disabled={busy || !isOwner}>
                Set Max LTV
              </button>
            </form>

            <div className="form-group">
              <label>Emergency Circuit Breaker</label>
              <button
                className={`btn ${isPaused ? "btn-success" : "btn-danger"}`}
                type="button"
                disabled={busy || !isOwner}
                onClick={handleTogglePause}
              >
                {isPaused ? "Unpause Protocol" : "Pause Protocol"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 24 }}>
        <h2>On-Chain Event Log (Latest 20 Events)</h2>
        {events.length === 0 ? (
          <p style={{ color: "var(--muted)", fontSize: "0.9rem" }}>No events recorded yet.</p>
        ) : (
          <div className="events-list">
            {events.map((ev) => (
              <div className="event-item" key={ev.key}>
                <div>
                  <strong>{ev.name}</strong>{" "}
                  <span style={{ color: "var(--muted)" }}>({ev.args})</span>
                </div>
                <span style={{ color: "var(--muted)" }}>Block #{ev.blockNumber}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
