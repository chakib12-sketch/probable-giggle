const { ethers } = require('ethers');
const Web3 = require('web3');
const axios = require('axios');
const crypto = require('crypto');

class Web3Service {
  constructor() {
    // Configuration des providers
    this.providers = {
      ethereum: new ethers.JsonRpcProvider(process.env.ETHEREUM_RPC_URL || 'https://mainnet.infura.io/v3/YOUR_INFURA_KEY'),
      polygon: new ethers.JsonRpcProvider(process.env.POLYGON_RPC_URL || 'https://polygon-mainnet.infura.io/v3/YOUR_INFURA_KEY'),
      bsc: new ethers.JsonRpcProvider(process.env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org/')
    };

    // Configuration des contrats de tokens populaires
    this.tokenContracts = {
      // Ethereum Mainnet
      USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6, network: 'ethereum' },
      USDC: { address: '0xA0b86a33E6417cB9c10b4eaFE6579b08a0aE9c08', decimals: 6, network: 'ethereum' },
      DAI: { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18, network: 'ethereum' },
      
      // Polygon
      USDT_POLYGON: { address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, network: 'polygon' },
      USDC_POLYGON: { address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', decimals: 6, network: 'polygon' },
    };

    this.supportedNetworks = ['ethereum', 'polygon', 'bsc', 'bitcoin'];
    this.wallet = null;
  }

  // Initialiser le service avec un wallet de plateforme
  async initializePlatformWallet() {
    try {
      if (!process.env.PLATFORM_WALLET_PRIVATE_KEY) {
        throw new Error('Clé privée du wallet plateforme non configurée');
      }

      this.wallet = new ethers.Wallet(
        process.env.PLATFORM_WALLET_PRIVATE_KEY,
        this.providers.ethereum
      );

      console.log('✅ Wallet plateforme initialisé:', this.wallet.address);
      return this.wallet.address;
    } catch (error) {
      console.error('❌ Erreur initialisation wallet:', error.message);
      throw error;
    }
  }

  // Générer une adresse de dépôt unique pour un utilisateur
  async generateDepositAddress(userId, currency = 'ETH') {
    try {
      // Générer une clé privée dérivée de manière déterministe
      const seed = `${process.env.WALLET_SEED || 'default_seed'}_${userId}_${currency}`;
      const privateKey = ethers.keccak256(ethers.toUtf8Bytes(seed));
      
      const wallet = new ethers.Wallet(privateKey);
      
      return {
        address: wallet.address,
        privateKey: privateKey, // À chiffrer avant stockage en DB
        currency,
        userId
      };
    } catch (error) {
      console.error('Erreur génération adresse:', error.message);
      throw error;
    }
  }

  // Obtenir le solde d'une adresse
  async getBalance(address, currency = 'ETH', network = 'ethereum') {
    try {
      const provider = this.providers[network];
      
      if (currency === 'ETH' || currency === 'MATIC' || currency === 'BNB') {
        // Balance native
        const balance = await provider.getBalance(address);
        return {
          balance: ethers.formatEther(balance),
          currency,
          address,
          network
        };
      } else {
        // Balance de token ERC-20
        const tokenConfig = this.tokenContracts[currency];
        if (!tokenConfig) {
          throw new Error(`Token ${currency} non supporté`);
        }

        const contract = new ethers.Contract(
          tokenConfig.address,
          ['function balanceOf(address) view returns (uint256)'],
          this.providers[tokenConfig.network]
        );

        const balance = await contract.balanceOf(address);
        const formattedBalance = ethers.formatUnits(balance, tokenConfig.decimals);

        return {
          balance: formattedBalance,
          currency,
          address,
          network: tokenConfig.network
        };
      }
    } catch (error) {
      console.error('Erreur récupération balance:', error.message);
      throw error;
    }
  }

  // Surveiller les transactions entrantes
  async monitorIncomingTransactions(address, currency, callback) {
    try {
      const network = this.getNetworkForCurrency(currency);
      const provider = this.providers[network];

      if (currency === 'ETH' || currency === 'MATIC' || currency === 'BNB') {
        // Surveiller les transactions natives
        provider.on('block', async (blockNumber) => {
          try {
            const block = await provider.getBlock(blockNumber, true);
            
            for (const tx of block.transactions || []) {
              if (tx.to && tx.to.toLowerCase() === address.toLowerCase() && tx.value > 0) {
                const receipt = await provider.getTransactionReceipt(tx.hash);
                if (receipt.status === 1) {
                  await callback({
                    hash: tx.hash,
                    from: tx.from,
                    to: tx.to,
                    value: ethers.formatEther(tx.value),
                    currency,
                    blockNumber: receipt.blockNumber,
                    timestamp: new Date()
                  });
                }
              }
            }
          } catch (error) {
            console.error('Erreur surveillance block:', error.message);
          }
        });
      } else {
        // Surveiller les transactions de tokens ERC-20
        const tokenConfig = this.tokenContracts[currency];
        if (tokenConfig) {
          const contract = new ethers.Contract(
            tokenConfig.address,
            ['event Transfer(address indexed from, address indexed to, uint256 value)'],
            this.providers[tokenConfig.network]
          );

          contract.on('Transfer', async (from, to, value, event) => {
            if (to.toLowerCase() === address.toLowerCase()) {
              await callback({
                hash: event.transactionHash,
                from,
                to,
                value: ethers.formatUnits(value, tokenConfig.decimals),
                currency,
                blockNumber: event.blockNumber,
                timestamp: new Date()
              });
            }
          });
        }
      }

      console.log(`📡 Surveillance activée pour ${address} (${currency})`);
    } catch (error) {
      console.error('Erreur surveillance transactions:', error.message);
      throw error;
    }
  }

  // Effectuer un retrait (withdrawal)
  async processWithdrawal(fromAddress, toAddress, amount, currency, privateKey) {
    try {
      const network = this.getNetworkForCurrency(currency);
      const provider = this.providers[network];
      const wallet = new ethers.Wallet(privateKey, provider);

      let txHash;

      if (currency === 'ETH' || currency === 'MATIC' || currency === 'BNB') {
        // Retrait de crypto native
        const tx = await wallet.sendTransaction({
          to: toAddress,
          value: ethers.parseEther(amount.toString()),
          gasLimit: 21000
        });

        await tx.wait();
        txHash = tx.hash;
      } else {
        // Retrait de token ERC-20
        const tokenConfig = this.tokenContracts[currency];
        if (!tokenConfig) {
          throw new Error(`Token ${currency} non supporté`);
        }

        const contract = new ethers.Contract(
          tokenConfig.address,
          ['function transfer(address to, uint256 amount) returns (bool)'],
          wallet
        );

        const tx = await contract.transfer(
          toAddress,
          ethers.parseUnits(amount.toString(), tokenConfig.decimals)
        );

        await tx.wait();
        txHash = tx.hash;
      }

      return {
        success: true,
        transactionHash: txHash,
        from: fromAddress,
        to: toAddress,
        amount,
        currency,
        network
      };

    } catch (error) {
      console.error('Erreur retrait crypto:', error.message);
      throw error;
    }
  }

  // Obtenir les prix en temps réel
  async getCryptoPrices(currencies = ['bitcoin', 'ethereum', 'polygon', 'binancecoin']) {
    try {
      const response = await axios.get('https://api.coingecko.com/api/v3/simple/price', {
        params: {
          ids: currencies.join(','),
          vs_currencies: 'eur,usd',
          include_24hr_change: true,
          include_market_cap: true
        }
      });

      return response.data;
    } catch (error) {
      console.error('Erreur récupération prix:', error.message);
      throw error;
    }
  }

  // Convertir montant fiat vers crypto
  async convertFiatToCrypto(fiatAmount, fiatCurrency, cryptoCurrency) {
    try {
      const coinGeckoIds = {
        'BTC': 'bitcoin',
        'ETH': 'ethereum',
        'USDT': 'tether',
        'USDC': 'usd-coin',
        'MATIC': 'polygon'
      };

      const coinId = coinGeckoIds[cryptoCurrency.toUpperCase()];
      if (!coinId) {
        throw new Error(`Crypto ${cryptoCurrency} non supportée`);
      }

      const prices = await this.getCryptoPrices([coinId]);
      const cryptoPrice = prices[coinId][fiatCurrency.toLowerCase()];

      const cryptoAmount = fiatAmount / cryptoPrice;
      
      return {
        fiatAmount,
        fiatCurrency,
        cryptoAmount,
        cryptoCurrency,
        exchangeRate: cryptoPrice,
        timestamp: new Date()
      };
    } catch (error) {
      console.error('Erreur conversion:', error.message);
      throw error;
    }
  }

  // Vérifier qu'une transaction existe sur la blockchain
  async verifyTransaction(txHash, expectedAmount, expectedRecipient, currency) {
    try {
      const network = this.getNetworkForCurrency(currency);
      const provider = this.providers[network];

      const tx = await provider.getTransaction(txHash);
      if (!tx) {
        throw new Error('Transaction non trouvée');
      }

      const receipt = await provider.getTransactionReceipt(txHash);
      if (receipt.status !== 1) {
        throw new Error('Transaction échouée');
      }

      let isValid = false;
      let actualAmount = '0';

      if (currency === 'ETH' || currency === 'MATIC' || currency === 'BNB') {
        // Vérification transaction native
        isValid = tx.to && tx.to.toLowerCase() === expectedRecipient.toLowerCase();
        actualAmount = ethers.formatEther(tx.value);
      } else {
        // Vérification transaction token ERC-20
        const tokenConfig = this.tokenContracts[currency];
        if (tokenConfig) {
          const iface = new ethers.Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);
          
          for (const log of receipt.logs) {
            if (log.address.toLowerCase() === tokenConfig.address.toLowerCase()) {
              try {
                const parsed = iface.parseLog(log);
                if (parsed.name === 'Transfer' && 
                    parsed.args.to.toLowerCase() === expectedRecipient.toLowerCase()) {
                  isValid = true;
                  actualAmount = ethers.formatUnits(parsed.args.value, tokenConfig.decimals);
                  break;
                }
              } catch (e) {
                // Log non parseable, continuer
              }
            }
          }
        }
      }

      return {
        isValid: isValid && parseFloat(actualAmount) >= parseFloat(expectedAmount),
        actualAmount,
        expectedAmount,
        transactionHash: txHash,
        blockNumber: receipt.blockNumber,
        confirmations: await provider.getBlockNumber() - receipt.blockNumber
      };

    } catch (error) {
      console.error('Erreur vérification transaction:', error.message);
      throw error;
    }
  }

  // Calculer les frais de transaction estimés
  async estimateTransactionFee(currency, network = 'ethereum') {
    try {
      const provider = this.providers[network];
      
      // Obtenir le prix du gas actuel
      const feeData = await provider.getFeeData();
      
      let gasLimit = 21000; // Transaction ETH standard
      if (currency !== 'ETH' && currency !== 'MATIC' && currency !== 'BNB') {
        gasLimit = 65000; // Transaction token ERC-20
      }

      const estimatedFee = feeData.gasPrice * BigInt(gasLimit);
      const feeInEth = ethers.formatEther(estimatedFee);

      return {
        gasPrice: ethers.formatUnits(feeData.gasPrice, 'gwei'),
        gasLimit,
        estimatedFee: feeInEth,
        currency: network === 'ethereum' ? 'ETH' : network === 'polygon' ? 'MATIC' : 'BNB'
      };
    } catch (error) {
      console.error('Erreur estimation frais:', error.message);
      throw error;
    }
  }

  // Obtenir le réseau pour une devise donnée
  getNetworkForCurrency(currency) {
    const networkMapping = {
      'ETH': 'ethereum',
      'USDT': 'ethereum',
      'USDC': 'ethereum',
      'DAI': 'ethereum',
      'MATIC': 'polygon',
      'USDT_POLYGON': 'polygon',
      'USDC_POLYGON': 'polygon',
      'BNB': 'bsc'
    };

    return networkMapping[currency] || 'ethereum';
  }

  // Nettoyer les ressources
  cleanup() {
    for (const provider of Object.values(this.providers)) {
      provider.removeAllListeners();
    }
    console.log('🧹 Surveillance Web3 nettoyée');
  }
}

// Service Bitcoin séparé (utilise une API REST)
class BitcoinService {
  constructor() {
    this.apiUrl = 'https://api.blockcypher.com/v1/btc/main';
    this.testnetUrl = 'https://api.blockcypher.com/v1/btc/test3';
    this.isTestnet = process.env.NODE_ENV !== 'production';
  }

  // Générer une nouvelle adresse Bitcoin
  async generateAddress() {
    try {
      const url = this.isTestnet ? this.testnetUrl : this.apiUrl;
      const response = await axios.post(`${url}/addrs`, {
        token: process.env.BLOCKCYPHER_TOKEN
      });

      return {
        address: response.data.address,
        privateKey: response.data.private, // À chiffrer avant stockage
        publicKey: response.data.public,
        wif: response.data.wif
      };
    } catch (error) {
      console.error('Erreur génération adresse Bitcoin:', error.message);
      throw error;
    }
  }

  // Obtenir le solde Bitcoin
  async getBalance(address) {
    try {
      const url = this.isTestnet ? this.testnetUrl : this.apiUrl;
      const response = await axios.get(`${url}/addrs/${address}/balance`);

      return {
        balance: response.data.balance / 100000000, // Satoshi vers BTC
        unconfirmedBalance: response.data.unconfirmed_balance / 100000000,
        address
      };
    } catch (error) {
      console.error('Erreur récupération balance Bitcoin:', error.message);
      throw error;
    }
  }

  // Surveiller les transactions Bitcoin
  async monitorAddress(address, callback) {
    try {
      const url = this.isTestnet ? this.testnetUrl : this.apiUrl;
      
      // Utiliser WebSocket pour surveillance en temps réel
      const WebSocket = require('ws');
      const ws = new WebSocket('wss://socket.blockcypher.com/v1/btc/main');

      ws.on('open', () => {
        ws.send(JSON.stringify({
          event: 'confirmed-tx',
          address: address
        }));
        console.log(`📡 Surveillance Bitcoin activée pour ${address}`);
      });

      ws.on('message', async (data) => {
        const transaction = JSON.parse(data);
        await callback({
          hash: transaction.hash,
          value: transaction.total / 100000000,
          confirmations: transaction.confirmations,
          timestamp: new Date(transaction.confirmed)
        });
      });

      return ws;
    } catch (error) {
      console.error('Erreur surveillance Bitcoin:', error.message);
      throw error;
    }
  }
}

module.exports = {
  Web3Service,
  BitcoinService
};