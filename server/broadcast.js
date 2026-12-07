// Envío REAL de transacciones SOLO en testnet. Nunca en mainnet.
// La clave privada vive en server/.env y jamás se devuelve al cliente.
import { getChain } from '../shared/chains.js';

const MAX_VALUE_WEI = BigInt(process.env.BROADCAST_MAX_VALUE_WEI || '100000000000000000'); // 0.1 ETH/nativo
const MAX_GAS = BigInt(process.env.BROADCAST_MAX_GAS || '1000000');
const CONFIRM_TOKEN = 'BROADCAST_TESTNET';

export function assertBroadcastAllowed(network) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  if (!chain.testnet) throw new Error('BLOQUEADO: el envío real solo está permitido en testnets.');
  if (process.env.BROADCAST_ENABLED !== '1') {
    throw new Error('BROADCAST_ENABLED=1 no está configurado en server/.env.');
  }
  if (!process.env.BROADCAST_PRIVATE_KEY) {
    throw new Error('BROADCAST_PRIVATE_KEY no configurada en server/.env.');
  }
  return chain;
}

export async function broadcastTestnet({ network, to, data, valueWei = '0', gasLimit, confirm }) {
  const chain = assertBroadcastAllowed(network);
  if (confirm !== CONFIRM_TOKEN) {
    throw new Error(`Confirmación requerida: envía confirm="${CONFIRM_TOKEN}".`);
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(String(to || ''))) throw new Error('Dirección destino inválida.');
  if (!/^0x([0-9a-fA-F]{2})*$/.test(String(data || '')) || String(data).length > 20000) {
    throw new Error('Calldata inválida o demasiado larga.');
  }

  const value = BigInt(valueWei || '0');
  const gas = BigInt(gasLimit || '300000');
  if (value < 0n || value > MAX_VALUE_WEI) throw new Error(`Valor fuera del límite (máx ${MAX_VALUE_WEI} wei).`);
  if (gas < 21000n || gas > MAX_GAS) throw new Error(`Gas fuera del límite (máx ${MAX_GAS}).`);

  const { ethers } = await import('ethers');
  const rpcUrl = process.env[`RPC_${network.toUpperCase()}`] || chain.rpc[0];
  const provider = new ethers.JsonRpcProvider(rpcUrl, chain.chainId, { staticNetwork: true });
  const wallet = new ethers.Wallet(process.env.BROADCAST_PRIVATE_KEY, provider);

  if ((await provider.getNetwork()).chainId !== BigInt(chain.chainId)) {
    throw new Error('El RPC no coincide con la chainId de la testnet.');
  }

  const tx = { to, data, value, gasLimit: gas };

  // Preflight: si la llamada revierte, no se envía nada.
  try {
    await provider.call(tx);
  } catch (e) {
    throw new Error(`Simulación previa fallida, no se envió nada: ${e.shortMessage || e.message}`);
  }

  const balance = await provider.getBalance(wallet.address);
  const feeData = await provider.getFeeData();
  const gasPrice = feeData.gasPrice || 1n;
  if (balance < value + gas * gasPrice) {
    throw new Error('Saldo insuficiente para valor + gas.');
  }

  const sent = await wallet.sendTransaction(tx);
  const receipt = await sent.wait();

  return {
    schema: 'radar.broadcast/1',
    network,
    chainId: chain.chainId,
    from: wallet.address,
    to,
    txHash: sent.hash,
    status: receipt?.status === 1 ? 'SUCCESS' : 'REVERTED',
    blockNumber: receipt?.blockNumber ?? null,
    gasUsed: receipt?.gasUsed?.toString() ?? null,
    verifiedAt: new Date().toISOString(),
    note: 'Transacción real enviada a TESTNET. Nunca se envía a mainnet desde esta herramienta.'
  };
}
