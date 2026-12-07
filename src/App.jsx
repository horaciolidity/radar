import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import Header from './components/Header';
import FilterBar from './components/FilterBar';
import ContractCard from './components/ContractCard';
import RadarControl from './components/RadarControl';
import { LayoutGrid, List as ListIcon, ShieldAlert, Cpu } from 'lucide-react';
import { supabase } from './lib/supabase';
import { contractManager } from './lib/contractManager';
import { cn } from './lib/utils';
import { NETWORK_NAMES } from '../shared/chains.js';
import WalletRadar from './components/WalletRadar';
import AuditPage from './components/AuditPage';

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [contracts, setContracts] = useState([]);
  const [activeFilters, setActiveFilters] = useState({
    network: 'all',
    safety: [],
    risk: [],
    age: 'all'
  });
  const [viewMode, setViewMode] = useState('grid');
  const [scanStatus, setScanStatus] = useState({
    activeScans: {},
    availableNetworks: NETWORK_NAMES
  });
  const [isLoading, setIsLoading] = useState(true);
  const [account, setAccount] = useState(null);
  const [foundThisSession, setFoundThisSession] = useState(0);
  const [linkedWallet, setLinkedWallet] = useState('');

  const mapDbToInternal = (dbRow) => ({
    id: dbRow.id,
    network: dbRow.network,
    address: dbRow.address,
    deployer: dbRow.deployer,
    blockNumber: dbRow.block_number,
    txHash: dbRow.tx_hash,
    timestamp: dbRow.timestamp,
    tag: dbRow.tag,
    riskScore: dbRow.risk_score,
    type: dbRow.type,
    name: dbRow.name,
    symbol: dbRow.symbol,
    findings: dbRow.findings,
    features: dbRow.features,
    isScam: dbRow.is_scam,
    isVulnerable: dbRow.is_vulnerable,
    hasLiquidity: dbRow.has_liquidity || false,
    isMintable: dbRow.is_mintable || false,
    isBurnable: dbRow.is_burnable || false
  });

  const fetchContracts = async (append = false) => {
    try {
      if (!append) setIsLoading(true);
      const LIMIT = 100;
      const offset = append ? contracts.length : 0;
      let query = supabase.from('contracts').select('*').order('timestamp', { ascending: false }).range(offset, offset + LIMIT - 1);
      if (activeFilters.network !== 'all') query = query.eq('network', activeFilters.network);
      const { data, error } = await query;
      if (error) throw error;
      if (data) {
        const newContracts = data.map(mapDbToInternal);
        setContracts(prev => append ? [...prev, ...newContracts] : newContracts);
      }
      setIsLoading(false);
    } catch (err) { console.error("Error fetching", err); setIsLoading(false); }
  };

  useEffect(() => {
    fetchContracts();
    const channel = supabase.channel('public:contracts').on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, (payload) => {
      if (payload.eventType === 'INSERT') {
        setContracts(prev => [mapDbToInternal(payload.new), ...prev.slice(0, 99)]);
        setFoundThisSession(prev => prev + 1);
      } else if (payload.eventType === 'UPDATE') {
        setContracts(prev => prev.map(c => c.id === payload.new.id ? mapDbToInternal(payload.new) : c));
      }
    }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeFilters.network]);

  const intervalsRef = useRef({});
  useEffect(() => {
    const activeNetworks = Object.keys(scanStatus.activeScans).filter(nw => scanStatus.activeScans[nw]);
    Object.keys(intervalsRef.current).forEach(network => {
      if (!scanStatus.activeScans[network]) {
        clearInterval(intervalsRef.current[network]);
        delete intervalsRef.current[network];
      }
    });
    activeNetworks.forEach(network => {
      if (!intervalsRef.current[network]) {
        contractManager.scanRecentBlocks(network, 1);
        intervalsRef.current[network] = setInterval(() => { contractManager.scanRecentBlocks(network); }, 15000);
      }
    });
  }, [scanStatus.activeScans]);

  const toggleScanning = (networkName) => {
    setScanStatus(prev => ({ ...prev, activeScans: { ...prev.activeScans, [networkName]: !prev.activeScans[networkName] } }));
  };

  const requestHistory = async (networkName) => {
    await contractManager.scanRecentBlocks(networkName, 10);
    alert(`Historical scan for ${networkName} completed!`);
  };

  const connectWallet = async () => {
    if (!window.ethereum) {
      alert('Instala MetaMask o un proveedor EIP-1193 para conectar la wallet.');
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      if (accounts?.[0]) {
        setAccount(accounts[0]);
        setLinkedWallet(accounts[0]);
      }
    } catch (e) {
      console.error('[radar] wallet connect', e);
    }
  };

  const handleSearch = async (address) => {
    if (!address.startsWith('0x')) return;
    const networks = activeFilters.network !== 'all' ? [activeFilters.network] : NETWORK_NAMES;
    for (const network of networks) {
      const result = await contractManager.findAndAnalyze(address, network);
      if (result) { fetchContracts(); return; }
    }
    alert('No se encontró contrato con esa dirección en ninguna red soportada.');
  };

  const toggleFilter = (type, value) => {
    setActiveFilters(prev => {
      if (type === 'network' || type === 'age') return { ...prev, [type]: prev[type] === value ? 'all' : value };
      const currentList = prev[type];
      const newList = currentList.includes(value) ? currentList.filter(v => v !== value) : [...currentList, value];
      return { ...prev, [type]: newList };
    });
  };

  const filteredContracts = contracts.filter(contract => {
    if (activeFilters.network !== 'all' && contract.network.toLowerCase() !== activeFilters.network.toLowerCase()) return false;
    if (activeFilters.safety.includes('hasLiquidity') && !contract.hasLiquidity) return false;
    if (activeFilters.safety.includes('isSafe') && contract.tag !== 'SAFE') return false;
    if (activeFilters.risk.includes('isVulnerable') && !contract.isVulnerable) return false;
    return true;
  });

  const getActiveTab = () => {
    const path = location.pathname;
    if (path === '/wallets') return 'wallets';
    if (path === '/auditor') return 'auditor';
    return 'contracts';
  };

  const activeTab = getActiveTab();

  return (
    <div className="min-h-screen flex flex-col">
      <Header account={account} onConnect={connectWallet} onSearch={handleSearch} />

      <main className="flex-1 container mx-auto px-6 py-8">
        <div className="flex justify-center mb-12">
          <div className="bg-surface/50 p-1.5 rounded-2xl border border-white/5 flex gap-2">
            <button onClick={() => navigate('/')} className={cn("px-8 py-3 rounded-xl font-black text-xs uppercase tracking-widest transition-all italic", activeTab === 'contracts' ? "bg-primary text-black shadow-lg shadow-primary/20" : "text-zinc-500 hover:text-zinc-300")}>
              Hybrid Radar
            </button>
            <button onClick={() => navigate('/wallets')} className={cn("px-8 py-3 rounded-xl font-black text-xs uppercase tracking-widest transition-all italic", activeTab === 'wallets' ? "bg-primary text-black shadow-lg shadow-primary/20" : "text-zinc-500 hover:text-zinc-300")}>
              Wallet Finder
            </button>
            <button onClick={() => navigate('/auditor')} className={cn("px-8 py-3 rounded-xl font-black text-xs uppercase tracking-widest transition-all italic", activeTab === 'auditor' ? "bg-primary text-black shadow-lg shadow-primary/20" : "text-zinc-500 hover:text-zinc-300")}>
              Auditor Visual
            </button>
          </div>
        </div>

        <Routes>
          <Route path="/" element={
            <div className="animate-in fade-in duration-500">
              <section className="mb-12">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-primary font-mono text-sm uppercase">
                      <ShieldAlert size={16} className="animate-pulse" />
                      Hybrid Detection Mode Active {foundThisSession > 0 && `• [${foundThisSession} NEW HITS]`}
                    </div>
                    <h2 className="text-4xl font-black tracking-tight text-white uppercase italic">
                      Hybrid <span className="text-primary">Radar</span>
                    </h2>
                    <p className="text-zinc-400 max-w-xl">
                      Scanning for all market tokens and highlighting surgical vulnerabilities.
                    </p>
                    <p className="text-[10px] font-mono uppercase tracking-widest text-yellow-500/80">
                      Señales heurísticas de descubrimiento · NO son auditorías. Verifica siempre en Auditor Visual con pruebas ejecutadas.
                    </p>
                  </div>

                  <div className="flex bg-surface border border-white/5 rounded-lg p-1">
                    <button onClick={() => setViewMode('grid')} className={`p-2 rounded-md ${viewMode === 'grid' ? 'bg-zinc-800 text-white' : 'text-zinc-500'}`}><LayoutGrid size={18} /></button>
                    <button onClick={() => setViewMode('list')} className={`p-2 rounded-md ${viewMode === 'list' ? 'bg-zinc-800 text-white' : 'text-zinc-500'}`}><ListIcon size={18} /></button>
                  </div>
                </div>

                <div className="mt-8">
                  <RadarControl scanStatus={scanStatus} onToggle={toggleScanning} onHistory={requestHistory} />
                </div>

                <div className="mt-8">
                  <FilterBar activeFilters={activeFilters} toggleFilter={toggleFilter} />
                </div>
              </section>

              <div className="flex items-center justify-between mb-6 px-2">
                <div className="text-xs font-mono text-zinc-500 uppercase tracking-widest">
                  Showing <span className="text-white font-bold">{filteredContracts.length}</span> active signals
                </div>
              </div>

              {filteredContracts.length > 0 ? (
                <div className={viewMode === 'grid' ? "radar-grid" : "space-y-4 max-w-4xl mx-auto"}>
                  {filteredContracts.map((contract) => (
                    <div key={contract.id}>
                      <ContractCard contract={contract} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-24 text-center glass-card rounded-3xl border-dashed border-2 flex flex-col items-center gap-4 border-white/5">
                  <div className="w-16 h-16 bg-surface-lighter rounded-full flex items-center justify-center text-zinc-600"><Cpu size={32} className="animate-spin-slow" /></div>
                  <div className="space-y-1">
                    <h3 className="text-xl font-bold text-white">No signals detected</h3>
                    <p className="text-zinc-500">Scanning networks for tokens...</p>
                  </div>
                </div>
              )}
            </div>
          } />
          <Route path="/wallets" element={<WalletRadar />} />
          <Route path="/auditor" element={<AuditPage roleAddress={linkedWallet} onRoleChange={setLinkedWallet} />} />
        </Routes>
      </main>

      <footer className="py-8 border-t border-white/5 mt-12 bg-surface/30">
        <div className="container mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="text-[10px] font-mono text-zinc-600 uppercase tracking-widest">
            &copy; 2026 Hybrid Radar Alpha // Professional Security Intel
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
