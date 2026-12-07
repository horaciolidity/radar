// Capa P1: quién tiene el poder y cuánto puede drenar. Todo con datos de chain.
import { getChain } from '../shared/chains.js';

async function rpcCall(url, method, params) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  const data = await response.json();
  if (data.error) throw new Error(data.error.message);
  return data.result;
}

export function resolveRpc(network) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  const envUrl = process.env[`RPC_${network.toUpperCase()}`];
  return envUrl || chain.rpc[0];
}

async function rpcAny(network, method, params) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  const candidates = [process.env[`RPC_${network.toUpperCase()}`], ...chain.rpc].filter(Boolean);
  let lastError;
  for (const url of candidates) {
    try { return await rpcCall(url, method, params); } catch (e) { lastError = e; }
  }
  throw lastError || new Error('Sin RPC disponible');
}

const ROLE_GETTERS = /owner|operator|admin|rescuer|pauser|minter|implementation|receiver|staking/i;

export async function findPrivilegedAddresses(abi, network, target, blockNumber) {
  // No filtrar por ABI: muchos contratos heredan owner() pero no lo exponen en el ABI publicado.
  const common = ['owner()', 'operator()', 'admin()', 'getOwner()', 'taxWallet()', 'feeReceiver()',
    'marketingWallet()', 'devWallet()', 'teamWallet()', 'implementation()'];
  const fromAbi = (Array.isArray(abi) ? abi : [])
    .filter(f => f.type === 'function'
      && (f.stateMutability === 'view' || f.stateMutability === 'pure')
      && Array.isArray(f.inputs) && f.inputs.length === 0
      && ROLE_GETTERS.test(f.name || ''))
    .map(f => `${f.name}()`);
  const views = [...new Set([...common, ...fromAbi])].slice(0, 14);

  const blockTag = `0x${blockNumber.toString(16)}`;
  const found = [];
  for (const signature of views) {
    try {
      const result = await rpcAny(network, 'eth_call', [{ to: target, data: await keccakSelector(signature) }, blockTag]);
      if (result && result.length >= 66) {
        const value = '0x' + result.slice(26, 66);
        if (value !== '0x' + '0'.repeat(40) && !found.includes(value)) found.push(value);
      }
    } catch { /* getter inexistente o revierte */ }
  }
  try {
    const role = '0x' + '0'.repeat(64);
    const data = await keccakSelector('getRoleMember(bytes32,uint256)') + role + '0'.repeat(64);
    const result = await rpcAny(network, 'eth_call', [{ to: target, data }, blockTag]);
    if (result && result.length >= 66) {
      const value = '0x' + result.slice(26, 66);
      if (value !== '0x' + '0'.repeat(40) && !found.includes(value)) found.push(value);
    }
  } catch { /* sin roles */ }
  return found.slice(0, 8);
}

export async function findPrivileged(abi, network, target, blockNumber) {
  const all = await findPrivilegedAddresses(abi, network, target, blockNumber);
  return all[0] || null;
}

// Keccak de selectores comunes. Se calcula con ethers (ya dependencia del servidor).
let ethersPromise;
async function keccakSelector(signature) {
  if (!ethersPromise) ethersPromise = import('ethers');
  const { id } = await ethersPromise;
  return id(signature).slice(0, 10);
}

export async function ethBalanceAt(network, address, blockNumber) {
  const result = await rpcAny(network, 'eth_getBalance', [address, `0x${blockNumber.toString(16)}`]);
  return BigInt(result);
}

export async function currentBlock(network) {
  const result = await rpcAny(network, 'eth_blockNumber', []);
  return parseInt(result, 16);
}

export async function ethPriceUsd() {
  try {
    const response = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd');
    const data = await response.json();
    return Number(data.ethereum?.usd) || 0;
  } catch {
    return 0;
  }
}

export async function balanceOfAt(network, tokenAddress, holder, blockNumber) {
  const selector = await keccakSelector('balanceOf(address)');
  const data = selector + holder.slice(2).toLowerCase().padStart(64, '0');
  const raw = await rpcAny(network, 'eth_call', [{ to: tokenAddress, data }, `0x${blockNumber.toString(16)}`]);
  return BigInt(raw);
}

export async function tokenBalancesAt(network, holder, blockNumber, ethPrice = 0) {
  const chain = getChain(network);
  const tokens = chain?.tokens || [];
  const tag = `0x${blockNumber.toString(16)}`;
  const selector = await keccakSelector('balanceOf(address)');
  const results = [];
  for (const token of tokens) {
    try {
      const data = selector + token.address.slice(2).toLowerCase().padStart(64, '0');
      const raw = await rpcAny(network, 'eth_call', [{ to: token.address, data }, tag]);
      const amount = Number(BigInt(raw)) / (10 ** token.decimals);
      if (amount <= 0) continue;
      const usd = ['USDT', 'USDC', 'DAI'].includes(token.symbol) ? amount : amount * ethPrice;
      results.push({ symbol: token.symbol, amount, usd, address: token.address });
    } catch { /* token sin balance o call fallido */ }
  }
  return results;
}

export async function inspectRoles(network, addresses, blockNumber) {
  const tag = `0x${blockNumber.toString(16)}`;
  const getOwners = await keccakSelector('getOwners()');
  const getThreshold = await keccakSelector('getThreshold()');
  const { AbiCoder } = await import('ethers');
  const coder = AbiCoder.defaultAbiCoder();
  const out = [];
  for (const address of addresses) {
    const code = await rpcAny(network, 'eth_getCode', [address, tag]).catch(() => '0x');
    const isContract = !!code && code !== '0x';
    let owners = [];
    let threshold = null;
    if (isContract) {
      try {
        const raw = await rpcAny(network, 'eth_call', [{ to: address, data: getOwners }, tag]);
        owners = coder.decode(['address[]'], raw)[0].map(a => a.toLowerCase());
      } catch { /* no es Safe */ }
      try {
        const raw = await rpcAny(network, 'eth_call', [{ to: address, data: getThreshold }, tag]);
        threshold = Number(BigInt(raw));
      } catch { /* sin umbral */ }
    }
    const isMultisig = owners.length > 1 && threshold !== null;
    out.push({
      address,
      isContract,
      isMultisig,
      owners: owners.slice(0, 10),
      threshold,
      risk: isMultisig ? 'MULTISIG' : 'EOA_SINGLE_POINT'
    });
  }
  return out;
}

export function parseConsoleValues(logs) {
  const text = String(logs || '');
  const marker = text.lastIndexOf('Logs:');
  if (marker < 0) return [];
  const block = text.slice(marker + 5).split(/Suite result/)[0];
  return (block.match(/\b\d+\b/g) || []).map(Number);
}

export function parseConsoleValue(logs) {
  const matches = String(logs || '').match(/Logs:\s*(?:\r?\n)?\s*(\d+)/g);
  if (!matches?.length) return null;
  const last = matches[matches.length - 1].match(/(\d+)\s*$/);
  return last ? Number(last[1]) : null;
}
