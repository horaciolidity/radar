import { ethers } from 'ethers';
import { supabase } from './supabase';
import { CHAINS, NETWORK_NAMES } from '../../shared/chains.js';

const RPC_CONFIG = Object.fromEntries(NETWORK_NAMES.map(n => [n, CHAINS[n].rpc]));
const NETWORK_IDS = Object.fromEntries(NETWORK_NAMES.map(n => [n, CHAINS[n].chainId]));
const DEX_CONFIG = Object.fromEntries(NETWORK_NAMES.map(n => [n, {
    factory: CHAINS[n].factory,
    weth: CHAINS[n].wrapped,
    symbol: CHAINS[n].native
}]));

const SIGNATURES = {
    SELFDESTRUCT: 'ff',
    DELEGATECALL: 'f4',
    TRANSFER: 'a9059cbb',
    OWNER: '8da5cb5b',
    MINT: '40c10f19',
    TOTAL_SUPPLY: '18160ddd'
};

const FACTORY_ABI = ["function getPair(address tokenA, address tokenB) view returns (address pair)"];
const PAIR_ABI = ["function getReserves() view returns (uint112, uint112, uint32)", "function token0() view returns (address)"];

export async function analyzeContract(address, deployer, provider, network) {
    const analysis = {
        id: `${network}-${address}`.toLowerCase(),
        address, deployer, network,
        risk_score: 0, findings: [], type: "Unknown", features: [],
        name: "Unknown Contract", symbol: "???",
        timestamp: new Date().toISOString(),
        is_scam: false, is_vulnerable: false, tag: "SAFE",
        has_liquidity: false, is_mintable: false, is_burnable: false
    };

    try {
        const bytecode = await provider.getCode(address);
        if (bytecode === '0x' || !bytecode || bytecode === '0x0') return null;

        const isProxy = bytecode.includes('363d3d373d3d3d363d73') || (bytecode.length > 2 && bytecode.length < 500);
        if (isProxy) {
            analysis.type = "Proxy";
            analysis.features.push("Proxy Architecture");
            analysis.risk_score += 20;
        }

        const isToken = bytecode.includes(SIGNATURES.TRANSFER) && bytecode.includes(SIGNATURES.TOTAL_SUPPLY);
        if (isToken) {
            analysis.type = "Token (ERC20)";
            analysis.features.push("ERC20 / Token");
            try {
                const contract = new ethers.Contract(address, ["function name() view returns (string)", "function symbol() view returns (string)"], provider);
                const [name, symbol] = await Promise.all([
                    contract.name().catch(() => "Unknown Token"),
                    contract.symbol().catch(() => "???")
                ]);
                analysis.name = name; analysis.symbol = symbol;
            } catch (e) { }
        }

        if ((isToken || bytecode.includes(SIGNATURES.TRANSFER)) && DEX_CONFIG[network]) {
            try {
                const { factory, weth, symbol: nativeSymbol } = DEX_CONFIG[network];
                const factoryContract = new ethers.Contract(factory, FACTORY_ABI, provider);
                const pair = await factoryContract.getPair(address, weth).catch(() => null);
                if (pair && pair !== ethers.ZeroAddress) {
                    const pairContract = new ethers.Contract(pair, PAIR_ABI, provider);
                    const reserves = await pairContract.getReserves().catch(() => null);
                    if (reserves) {
                        const t0 = await pairContract.token0().catch(() => "");
                        const wethRes = (t0.toLowerCase() === weth.toLowerCase()) ? reserves[0] : reserves[1];
                        const val = parseFloat(ethers.formatEther(wethRes));
                        if (val > 0) {
                            analysis.has_liquidity = true;
                            analysis.features.push(`Liquidity: ${val.toFixed(4)} ${nativeSymbol}`);
                        }
                    }
                }
            } catch (e) { }
        }

        // HEURISTICS
        if (bytecode.includes('f1') && bytecode.length > 2000) {
            analysis.findings.push({ type: "Possible Reentrancy", severity: "HIGH", description: "Contract uses low-level calls." });
            analysis.risk_score += 45;
        }
        if (bytecode.includes(SIGNATURES.SELFDESTRUCT)) {
            analysis.findings.push({ type: "Critical: SelfDestruct", severity: "CRITICAL", description: "SelfDestruct instruction detected." });
            analysis.risk_score += 85;
        }
        if (bytecode.includes(SIGNATURES.DELEGATECALL) && !isProxy) {
            analysis.findings.push({ type: "Critical: DelegateCall", severity: "CRITICAL", description: "Arbitrary delegatecall pattern." });
            analysis.risk_score += 90;
        }

        analysis.risk_score = Math.min(analysis.risk_score, 100);
        analysis.tag = analysis.risk_score >= 70 ? "CRITICAL" : (analysis.risk_score >= 40 ? "HIGH" : "SAFE");
        analysis.is_vulnerable = analysis.risk_score >= 40;
        analysis.is_scam = analysis.risk_score >= 75;

        return analysis;
    } catch (error) { return null; }
}

class ContractManager {
    constructor() {
        this.providers = {};
        this.lastBlocks = this.loadPersistedBlocks();
        this.rpcIndex = {};
        this.isScanning = {};
    }

    loadPersistedBlocks() {
        try { return JSON.parse(localStorage.getItem('radar_last_blocks')) || {}; } catch (e) { return {}; }
    }

    getProvider(network) {
        if (!this.providers[network]) {
            const urls = getRpcUrls(network);
            const url = urls[(this.rpcIndex[network] || 0) % urls.length];
            if (!url) return null;
            this.providers[network] = new ethers.JsonRpcProvider(url, NETWORK_IDS[network], { staticNetwork: true });
        }
        return this.providers[network];
    }

    rotateProvider(network) {
        this.rpcIndex[network] = (this.rpcIndex[network] || 0) + 1;
        this.providers[network] = null;
    }

    async scanRecentBlocks(network, countOrStartBlock = 20) {
        if (this.isScanning[network]) return;
        this.isScanning[network] = true;

        console.log(`[Radar] Scanning ${network}...`);
        const provider = this.getProvider(network);
        if (!provider) { this.isScanning[network] = false; return; }

        try {
            const current = await provider.getBlockNumber();
            let start = (typeof countOrStartBlock === 'number' && countOrStartBlock < 1000) ? current - countOrStartBlock : countOrStartBlock;

            if (this.lastBlocks[network] && start <= this.lastBlocks[network]) start = this.lastBlocks[network] + 1;
            if (start > current) { this.isScanning[network] = false; return; }

            for (let b = start; b <= current; b++) {
                const block = await provider.getBlock(b, true).catch(() => null);
                if (!block) continue;

                for (const tx of block.transactions) {
                    if (!tx.to || tx.to === ethers.ZeroAddress) {
                        const receipt = await provider.getTransactionReceipt(tx.hash).catch(() => null);
                        if (receipt && receipt.contractAddress) {
                            const analysis = await analyzeContract(receipt.contractAddress, tx.from, provider, network);
                            if (!analysis) continue;

                            const bal = await provider.getBalance(receipt.contractAddress).catch(() => 0n);
                            const hasValue = bal > 0n || analysis.has_liquidity;

                            if (hasValue) {
                                console.log(`[Radar 🎯] Hit on ${network}: ${receipt.contractAddress} | Value: ${hasValue}`);
                                if (bal > 0n) {
                                    const ethStr = parseFloat(ethers.formatEther(bal)).toFixed(4);
                                    analysis.features.push(`Native: ${ethStr}`);
                                }

                                analysis.block_number = b;
                                analysis.tx_hash = tx.hash;
                                analysis.timestamp = new Date(block.timestamp * 1000).toISOString();
                                await this.saveContract(analysis);
                            }
                        }
                    }
                }
            }
            this.lastBlocks[network] = current;
            localStorage.setItem('radar_last_blocks', JSON.stringify(this.lastBlocks));
        } catch (e) {
            console.error(`[Radar] Error on ${network}:`, e);
            this.rotateProvider(network);
        } finally {
            this.isScanning[network] = false;
        }
    }

    async saveContract(contract) {
        try {
            await supabase.from('contracts').upsert(contract, { onConflict: 'id' });
        } catch (e) {
            console.error("[Radar] Supabase Error:", e);
        }
    }

    async findAndAnalyze(address, network = 'Ethereum') {
        const provider = this.getProvider(network);
        if (!provider) return null;
        try {
            const analysis = await analyzeContract(address, ethers.ZeroAddress, provider, network);
            if (analysis) await this.saveContract(analysis);
            return analysis;
        } catch (e) { return null; }
    }

    getStatus(network) {
        return {
            lastBlock: this.lastBlocks[network] || null,
            isReady: !!this.providers[network],
            isScanning: !!this.isScanning[network]
        };
    }
}

const getRpcUrls = (network) => {
    const custom = import.meta.env[`VITE_RPC_${network.toUpperCase()}`];
    const defaults = RPC_CONFIG[network] || [];
    return custom ? [custom, ...defaults] : defaults;
};

export const contractManager = new ContractManager();
