// Registro único de redes. Cliente y servidor usan exactamente los mismos chain IDs.
// Etherscan V2 usa estos chainId para TODAS las redes (un solo endpoint).

export const CHAINS = {
  Ethereum: {
    chainId: 1,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'etherscan',
    rpc: ['https://cloudflare-eth.com', 'https://ethereum.publicnode.com', 'https://eth.llamarpc.com'],
    factory: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    wrapped: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
  },
  BSC: {
    chainId: 56,
    native: 'BNB',
    coingecko: 'binancecoin',
    fallbackPrice: 600,
    explorer: 'bscscan',
    rpc: ['https://bsc-dataseed.binance.org', 'https://binance.llamarpc.com', 'https://rpc.ankr.com/bsc'],
    factory: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73',
    wrapped: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
  },
  Polygon: {
    chainId: 137,
    native: 'MATIC',
    coingecko: 'matic-network',
    fallbackPrice: 0.4,
    explorer: 'polygonscan',
    rpc: ['https://polygon-rpc.com', 'https://polygon.llamarpc.com', 'https://polygon.publicnode.com'],
    factory: '0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32',
    wrapped: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270'
  },
  Base: {
    chainId: 8453,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'basescan',
    rpc: ['https://mainnet.base.org', 'https://base.publicnode.com', 'https://base.llamarpc.com'],
    factory: '0x8909Dc15e46C4A96d16279053B9F26870F605850',
    wrapped: '0x4200000000000000000000000000000000000006'
  },
  Arbitrum: {
    chainId: 42161,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'arbiscan',
    rpc: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum.llamarpc.com', 'https://arbitrum.publicnode.com'],
    factory: '0x1C232F01118CB8B424793ae03F870aa7D0ff7fFF',
    wrapped: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1'
  },
  Optimism: {
    chainId: 10,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'optimistic',
    rpc: ['https://mainnet.optimism.io', 'https://optimism.publicnode.com', 'https://optimism.llamarpc.com'],
    factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    wrapped: '0x4200000000000000000000000000000000000006'
  }
};

export const NETWORK_NAMES = Object.keys(CHAINS);

export function getChain(network) {
  return CHAINS[network] || null;
}

export function getChainId(network) {
  return CHAINS[network]?.chainId || null;
}

export function isSupportedNetwork(network) {
  return Object.prototype.hasOwnProperty.call(CHAINS, network);
}
