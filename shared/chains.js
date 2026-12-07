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
    wrapped: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    tokens: [
      { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      { symbol: 'DAI', address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 }
    ]
  },
  BSC: {
    chainId: 56,
    native: 'BNB',
    coingecko: 'binancecoin',
    fallbackPrice: 600,
    explorer: 'bscscan',
    rpc: ['https://bsc-dataseed.binance.org', 'https://binance.llamarpc.com', 'https://rpc.ankr.com/bsc'],
    factory: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73',
    wrapped: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    tokens: [
      { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 }
    ]
  },
  Polygon: {
    chainId: 137,
    native: 'MATIC',
    coingecko: 'matic-network',
    fallbackPrice: 0.4,
    explorer: 'polygonscan',
    rpc: ['https://polygon-rpc.com', 'https://polygon.llamarpc.com', 'https://polygon.publicnode.com'],
    factory: '0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32',
    wrapped: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    tokens: [
      { symbol: 'USDT', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
      { symbol: 'USDC', address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6 }
    ]
  },
  Base: {
    chainId: 8453,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'basescan',
    rpc: ['https://mainnet.base.org', 'https://base.publicnode.com', 'https://base.llamarpc.com'],
    factory: '0x8909Dc15e46C4A96d16279053B9F26870F605850',
    wrapped: '0x4200000000000000000000000000000000000006',
    tokens: [
      { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 }
    ]
  },
  Arbitrum: {
    chainId: 42161,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'arbiscan',
    rpc: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum.llamarpc.com', 'https://arbitrum.publicnode.com'],
    factory: '0x1C232F01118CB8B424793ae03F870aa7D0ff7fFF',
    wrapped: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    tokens: [
      { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
      { symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 }
    ]
  },
  Optimism: {
    chainId: 10,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'optimistic',
    rpc: ['https://mainnet.optimism.io', 'https://optimism.publicnode.com', 'https://optimism.llamarpc.com'],
    factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    wrapped: '0x4200000000000000000000000000000000000006',
    tokens: [
      { symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
      { symbol: 'USDT', address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', decimals: 6 }
    ]
  },

  'Ethereum Sepolia': {
    chainId: 11155111,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'sepolia',
    testnet: true,
    rpc: ['https://sepolia.drpc.org', 'https://rpc.sepolia.org', 'https://ethereum-sepolia.publicnode.com'],
    factory: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    wrapped: '0xfff9976782d46cc05630d1f6ebab18b1114a25062',
    tokens: []
  },
  'Optimism Sepolia': {
    chainId: 11155420,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'optimistic-sepolia',
    testnet: true,
    rpc: ['https://sepolia.optimism.io', 'https://optimism-sepolia.publicnode.com'],
    factory: '0x0000000000000000000000000000000000000000',
    wrapped: '0x4200000000000000000000000000000000000006',
    tokens: []
  },
  'Base Sepolia': {
    chainId: 84532,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'base-sepolia',
    testnet: true,
    rpc: ['https://sepolia.base.org', 'https://base-sepolia.publicnode.com'],
    factory: '0x0000000000000000000000000000000000000000',
    wrapped: '0x4200000000000000000000000000000000000006',
    tokens: []
  },
  'Arbitrum Sepolia': {
    chainId: 421614,
    native: 'ETH',
    coingecko: 'ethereum',
    fallbackPrice: 2300,
    explorer: 'arbiscan-sepolia',
    testnet: true,
    rpc: ['https://sepolia-rollup.arbitrum.io/rpc', 'https://arbitrum-sepolia.publicnode.com'],
    factory: '0x0000000000000000000000000000000000000000',
    wrapped: '0x4200000000000000000000000000000000000006',
    tokens: []
  },
  'Polygon Amoy': {
    chainId: 80002,
    native: 'MATIC',
    coingecko: 'matic-network',
    fallbackPrice: 0.4,
    explorer: 'polygon-amoy',
    testnet: true,
    rpc: ['https://rpc-amoy.polygon.technology', 'https://polygon-amoy.publicnode.com'],
    factory: '0x0000000000000000000000000000000000000000',
    wrapped: '0x19C6533970201a4c8A11f4c6a3994A0Ad7b29287',
    tokens: []
  },
  'BSC Testnet': {
    chainId: 97,
    native: 'BNB',
    coingecko: 'binancecoin',
    fallbackPrice: 600,
    explorer: 'bsc-testnet',
    testnet: true,
    rpc: ['https://data-seed-prebsc-1-s1.binance.org:8545', 'https://bsc-testnet.publicnode.com'],
    factory: '0x0000000000000000000000000000000000000000',
    wrapped: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',
    tokens: []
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
