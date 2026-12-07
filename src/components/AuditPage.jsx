import React, { useState, useEffect } from 'react';
import { Search, ShieldAlert, Cpu, Database, Network, FileCode, CheckCircle2, AlertTriangle, Info, Terminal, Zap } from 'lucide-react';
import RiskScoreBar from './RiskScoreBar';
import CodeViewer from './CodeViewer';
import VulnerabilityPanel from './VulnerabilityPanel';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';
import { auditService } from '../lib/auditService';
import { computeConfirmedScore } from '../../shared/audit.js';
import { CHAINS, NETWORK_NAMES } from '../../shared/chains.js';
import { buildReport, downloadHtmlReport, downloadJsonReport } from '../lib/report.js';

const AuditPage = ({ roleAddress = '', onRoleChange = () => {} }) => {
    const [inputMode, setInputMode] = useState('address'); // 'address' | 'manual'
    const [address, setAddress] = useState('');
    const [network, setNetwork] = useState('Ethereum');
    const [manualCode, setManualCode] = useState('');
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [auditResult, setAuditResult] = useState(null);
    const [selectedVuln, setSelectedVuln] = useState(null);
    const [analysisSteps, setAnalysisSteps] = useState([]);
    const [surfaceResult, setSurfaceResult] = useState(null);
    const [scanningSurface, setScanningSurface] = useState(false);
    const [scanningDeep, setScanningDeep] = useState(false);
    const [scanBlock, setScanBlock] = useState(null);
    const [useRealBalance, setUseRealBalance] = useState(false);
    const [broadcastOpen, setBroadcastOpen] = useState(false);
    const [broadcastForm, setBroadcastForm] = useState({ to: '', data: '0x', valueWei: '0', gasLimit: '300000', confirm: '' });
    const [broadcastResult, setBroadcastResult] = useState(null);
    const [sending, setSending] = useState(false);
    const [blastResult, setBlastResult] = useState(null);
    const [scanningBlast, setScanningBlast] = useState(false);
    const linkedWallet = roleAddress;

    const NETWORKS = NETWORK_NAMES;

    const addStep = (msg, status = 'loading') => {
        setAnalysisSteps(prev => [...prev, { id: Date.now(), msg, status }]);
    };

    const updateLastStep = (status) => {
        setAnalysisSteps(prev => {
            const next = [...prev];
            if (next.length > 0) {
                next[next.length - 1].status = status;
            }
            return next;
        });
    };

    const applyEvidence = (vulnId, evidence, testCode, poc) => {
        setAuditResult(prev => {
            if (!prev) return prev;
            const findings = (prev.findings || []).map(f => f.id === vulnId ? {
                ...f,
                ...(testCode !== undefined ? { testCode } : {}),
                ...(poc ? { poc } : {}),
                ...(evidence ? { evidence, hypothesis: evidence.status !== 'CONFIRMED' } : {})
            } : f);
            return {
                ...prev,
                findings,
                summary: { ...prev.summary, confirmedScore: computeConfirmedScore(findings) }
            };
        });
    };

    const runSurfaceScan = async () => {
        if (!auditResult?.address || !auditResult?.network) return;
        setScanningSurface(true); setSurfaceResult(null);
        try {
            const result = await auditService.scanSurface(auditResult.address, auditResult.network);
            setSurfaceResult(result);
            setScanBlock(result.fork?.blockNumber || null);
        } catch (e) {
            setSurfaceResult({ status: 'ERROR', verdict: e.message });
        } finally {
            setScanningSurface(false);
        }
    };

    const runDeepSurface = async () => {
        if (!auditResult?.address || !auditResult?.network) return;
        setScanningDeep(true); setSurfaceResult(null);
        try {
            const result = await auditService.scanSurface(auditResult.address, auditResult.network, 50, null, true);
            setSurfaceResult(result);
            setScanBlock(result.fork?.blockNumber || null);
        } catch (e) {
            setSurfaceResult({ status: 'ERROR', verdict: e.message });
        } finally {
            setScanningDeep(false);
        }
    };

    const runBlastRadius = async () => {
        if (!auditResult?.address || !auditResult?.network) return;
        setScanningBlast(true); setBlastResult(null);
        try {
            const result = await auditService.scanBlastRadius(auditResult.address, auditResult.network, linkedWallet.trim() || null, scanBlock, useRealBalance);
            setBlastResult(result);
        } catch (e) {
            setBlastResult({ status: 'ERROR', verdict: e.message });
        } finally {
            setScanningBlast(false);
        }
    };

    const executeAudit = async () => {
        if (inputMode === 'address' && !address.startsWith('0x')) {
            alert("Please enter a valid address");
            return null;
        }
        if (inputMode === 'manual' && manualCode.length < 50) {
            alert("Code too short for analysis");
            return null;
        }

        setIsAnalyzing(true);
        setAnalysisSteps([]);
        setAuditResult(null);
        setSurfaceResult(null);
        setBlastResult(null);
        setScanBlock(null);
        setBroadcastResult(null);
        setBroadcastOpen(false);

        try {
            addStep(`Analizando ${inputMode === 'address' ? address : 'código manual'}...`, 'loading');

            const data = await auditService.performAudit({
                address: inputMode === 'address' ? address : null,
                network: inputMode === 'address' ? network : null,
                code: inputMode === 'manual' ? manualCode : null
            });

            updateLastStep('done');
            setAuditResult(data.audit);
            return data.audit;
        } catch (err) {
            console.error(err);
            addStep(`Error: ${err.message}`, 'error');
            return null;
        } finally {
            setIsAnalyzing(false);
        }
    };

    const runAudit = async () => { await executeAudit(); };

    const handleBroadcast = async () => {
        setSending(true); setBroadcastResult(null);
        try {
            const result = await auditService.broadcastTestnet({ network: auditResult.network, ...broadcastForm });
            setBroadcastResult(result);
        } catch (e) {
            setBroadcastResult({ status: 'ERROR', error: e.message });
        } finally {
            setSending(false);
        }
    };

    const makeReport = () => buildReport({
        audit: auditResult,
        surface: surfaceResult,
        blast: blastResult,
        wallet: linkedWallet,
        useRealBalance
    });

    const runFullSequence = async () => {
        const result = await executeAudit();
        if (!result?.address || !result?.network) return;
        setScanningSurface(true);
        try {
            const surface = await auditService.scanSurface(result.address, result.network);
            setSurfaceResult(surface);
            const block = surface.fork?.blockNumber || null;
            setScanningSurface(false);
            setScanningBlast(true);
            const blast = await auditService.scanBlastRadius(
                result.address,
                result.network,
                linkedWallet.trim() || null,
                block,
                useRealBalance
            );
            setBlastResult(blast);
        } catch (e) {
            setBlastResult({ status: 'ERROR', verdict: `Secuencia incompleta: ${e.message}` });
        } finally {
            setScanningSurface(false);
            setScanningBlast(false);
        }
    };

    return (
        <div className="flex flex-col h-full max-w-7xl mx-auto py-6">
            {!auditResult && !isAnalyzing ? (
                <div className="flex-1 flex flex-col items-center justify-center space-y-12 py-12">
                    <div className="text-center space-y-4">
                        <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 text-primary mb-4">
                            <ShieldAlert size={18} />
                            <span className="text-xs font-black uppercase tracking-widest">Next-Gen Auditor</span>
                        </div>
                        <h1 className="text-6xl font-black italic text-white uppercase tracking-tighter">
                            Visual <span className="text-primary tracking-normal">Audit</span> Engine
                        </h1>
                        <p className="text-zinc-500 max-w-2xl mx-auto text-lg">
                            Identify reentrancy, honeypots, and rug-pull risks using combined static analysis and semantic AI scanning.
                        </p>
                    </div>

                    <div className="w-full max-w-2xl glass-card p-8 space-y-8">
                        {/* Toggle Mode */}
                        <div className="flex p-1 bg-surface-lighter rounded-xl border border-white/5">
                            <button
                                onClick={() => setInputMode('address')}
                                className={cn(
                                    "flex-1 py-3 rounded-lg text-xs font-black uppercase tracking-widest transition-all",
                                    inputMode === 'address' ? "bg-primary text-black" : "text-zinc-500 hover:text-zinc-300"
                                )}
                            >
                                Contract Address
                            </button>
                            <button
                                onClick={() => setInputMode('manual')}
                                className={cn(
                                    "flex-1 py-3 rounded-lg text-xs font-black uppercase tracking-widest transition-all",
                                    inputMode === 'manual' ? "bg-primary text-black" : "text-zinc-500 hover:text-zinc-300"
                                )}
                            >
                                Paste Code
                            </button>
                        </div>

                        {inputMode === 'address' ? (
                            <div className="space-y-4">
                                <div className="flex gap-4">
                                    <div className="flex-1 space-y-2">
                                        <label className="text-[10px] font-black text-zinc-500 uppercase ml-1">Network</label>
                                        <select
                                            value={network}
                                            onChange={(e) => setNetwork(e.target.value)}
                                            className="w-full bg-surface-lighter border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 ring-primary/50 appearance-none cursor-pointer"
                                        >
                                            {NETWORKS.map(nw => <option key={nw} value={nw}>{nw}{CHAINS[nw]?.testnet ? ' (testnet)' : ''}</option>)}
                                        </select>
                                    </div>
                                    <div className="flex-[2] space-y-2">
                                        <label className="text-[10px] font-black text-zinc-500 uppercase ml-1">Contract Address</label>
                                        <div className="relative">
                                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={18} />
                                            <input
                                                type="text"
                                                placeholder="0x..."
                                                value={address}
                                                onChange={(e) => setAddress(e.target.value)}
                                                className="w-full bg-surface-lighter border border-white/10 rounded-xl pl-12 pr-4 py-3 text-white placeholder:text-zinc-700 focus:outline-none focus:ring-2 ring-primary/50"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <label className="text-[10px] font-black text-zinc-500 uppercase ml-1">Solidity Code</label>
                                <textarea
                                    placeholder="/* Paste your Solidity code here */"
                                    value={manualCode}
                                    onChange={(e) => setManualCode(e.target.value)}
                                    className="w-full h-48 bg-surface-lighter border border-white/10 rounded-xl p-4 text-white font-mono text-sm placeholder:text-zinc-700 focus:outline-none focus:ring-2 ring-primary/50 resize-none"
                                />
                            </div>
                        )}

                        <button
                            onClick={runAudit}
                            className="w-full bg-primary hover:bg-primary-hover text-black font-black uppercase italic tracking-widest py-4 rounded-xl shadow-[0_0_20px_rgba(163,230,53,0.3)] transition-all flex items-center justify-center gap-3 active:scale-[0.98]"
                        >
                            <Cpu size={20} />
                            Analyze Smart Contract
                        </button>
                        {inputMode === 'address' && (
                            <button
                                onClick={runFullSequence}
                                disabled={isAnalyzing || scanningSurface || scanningBlast}
                                className="w-full py-3 bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/20 rounded-xl text-xs font-black uppercase tracking-widest text-orange-400 transition-all"
                            >
                                Auditoría completa ( superficie + blast radius, mismo bloque )
                            </button>
                        )}
                    </div>

                    <div className="flex gap-12 text-zinc-600">
                        <div className="flex items-center gap-2">
                            <Network size={16} /> <span className="text-[10px] font-mono">Multi-Chain Verified</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <FileCode size={16} /> <span className="text-[10px] font-mono">Static & AI Analysis</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Database size={16} /> <span className="text-[10px] font-mono">Supabase Sync</span>
                        </div>
                    </div>
                </div>
            ) : isAnalyzing ? (
                <div className="flex-1 flex flex-col items-center justify-center space-y-8">
                    <div className="relative">
                        <div className="w-24 h-24 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
                        <Cpu className="absolute inset-0 m-auto text-primary animate-pulse" size={32} />
                    </div>
                    <div className="w-full max-w-md space-y-4">
                        <h3 className="text-xl font-bold text-white text-center italic uppercase leading-tight">
                            Scanning security <span className="text-primary">vectors</span>...
                        </h3>
                        <div className="space-y-2 bg-surface p-4 rounded-2xl border border-white/5">
                            {analysisSteps.map((step) => (
                                <div key={step.id} className="flex items-center gap-3 text-xs font-mono">
                                    {step.status === 'loading' ? (
                                        <div className="w-3 h-3 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
                                    ) : step.status === 'done' ? (
                                        <CheckCircle2 size={12} className="text-primary" />
                                    ) : (
                                        <AlertTriangle size={12} className="text-red-500" />
                                    )}
                                    <span className={step.status === 'loading' ? 'text-white' : 'text-zinc-500'}>{step.msg}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-12 gap-6 h-[calc(100vh-180px)]">
                    {/* Header Area */}
                    <div className="col-span-12 flex items-center justify-between mb-2">
                        <div className="flex items-center gap-4">
                            <button
                                onClick={() => setAuditResult(null)}
                                className="p-2 rounded-lg bg-surface hover:bg-white/5 text-zinc-500 hover:text-white transition-all border border-white/5"
                            >
                                <Search size={18} />
                            </button>
                            <div>
                                <h2 className="text-xl font-black text-white italic truncate max-w-sm uppercase">
                                    {auditResult.name || 'Contract Audit'}
                                </h2>
                                <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-500">
                                    <span className="text-primary">{auditResult.network || 'Manual'}</span>
                                    <span>•</span>
                                    <span>{auditResult.address || 'Hash: ' + auditResult.hash?.slice(0, 10) + '...'}</span>
                                </div>
                            </div>
                        </div>

                        <div className="flex gap-4 items-center">
                            <div className="flex flex-col gap-1">
                                <span className="text-[8px] font-black uppercase tracking-widest text-zinc-500">Wallet de rol (opcional)</span>
                                <input
                                    value={linkedWallet}
                                    onChange={(e) => onRoleChange(e.target.value)}
                                    placeholder="0x..."
                                    className="w-44 bg-surface-lighter border border-white/10 rounded-lg px-3 py-1.5 text-[10px] font-mono text-white placeholder:text-zinc-700 focus:outline-none focus:ring-1 ring-primary/50"
                                />
                                <label className="flex items-center gap-1 text-[8px] font-black uppercase tracking-widest text-zinc-500 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={useRealBalance}
                                        onChange={(e) => setUseRealBalance(e.target.checked)}
                                        className="accent-primary"
                                    />
                                    Saldo real
                                </label>
                            </div>
                            {auditResult.address && (
                                <button
                                    onClick={runSurfaceScan}
                                    disabled={scanningSurface}
                                    className="flex items-center gap-2 px-4 py-2 bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/20 rounded-xl text-xs font-bold text-orange-400 transition-all uppercase tracking-wider"
                                >
                                    <Zap size={14} /> {scanningSurface ? 'Escaneando superficie...' : 'Atacante externo (fuzz)'}
                                </button>
                            )}
                            {auditResult.address && (
                                <button
                                    onClick={runDeepSurface}
                                    disabled={scanningDeep}
                                    className="flex items-center gap-2 px-4 py-2 bg-yellow-500/10 hover:bg-yellow-500/20 border border-yellow-500/20 rounded-xl text-xs font-bold text-yellow-400 transition-all uppercase tracking-wider"
                                >
                                    <Zap size={14} /> {scanningDeep ? 'Probando con montos reales...' : 'Pruebas concretas (deep)'}
                                </button>
                            )}
                            {auditResult.address && (
                                <button
                                    onClick={runBlastRadius}
                                    disabled={scanningBlast}
                                    className="flex items-center gap-2 px-4 py-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 rounded-xl text-xs font-bold text-red-400 transition-all uppercase tracking-wider"
                                >
                                    <ShieldAlert size={14} /> {scanningBlast ? 'Midiendo blast radius...' : 'Blast radius (operador)'}
                                </button>
                            )}
                            <button
                                onClick={() => downloadHtmlReport(makeReport())}
                                className="flex items-center gap-2 px-4 py-2 bg-primary/10 hover:bg-primary/20 border border-primary/20 rounded-xl text-xs font-bold text-primary transition-all uppercase tracking-wider"
                            >
                                <Terminal size={14} /> Descargar informe
                            </button>
                            <button
                                onClick={() => downloadJsonReport(makeReport())}
                                className="flex items-center gap-2 px-4 py-2 bg-surface hover:bg-white/5 border border-white/5 rounded-xl text-xs font-bold text-zinc-400 transition-all"
                            >
                                <Database size={14} /> JSON
                            </button>
                            {CHAINS[auditResult.network]?.testnet && (
                                <button
                                    onClick={() => setBroadcastOpen(v => !v)}
                                    className="flex items-center gap-2 px-4 py-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 rounded-xl text-xs font-bold text-red-400 transition-all uppercase tracking-wider"
                                >
                                    Enviar a testnet
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="col-span-12 flex items-center gap-2 px-4 py-2 rounded-lg border border-yellow-500/20 bg-yellow-500/5 text-[10px] font-mono uppercase tracking-widest text-yellow-500/90">
                        <Info size={13} />
                        Hallazgos = HIPÓTESIS de IA. El score es provisional. Ejecuta la prueba de cada finding para obtener evidencia real.
                    </div>

                    {surfaceResult && (
                        <div className={cn(
                            "col-span-12 p-4 rounded-lg border text-[10px] font-mono uppercase tracking-wider",
                            surfaceResult.status === 'SURFACE_CLEAN' ? "border-primary/20 bg-primary/5 text-primary" :
                                surfaceResult.status === 'VIOLATION_FOUND' ? "border-red-500/30 bg-red-500/10 text-red-400" :
                                    "border-white/10 bg-surface text-zinc-400"
                        )}>
                            <div className="font-black mb-1">
                                Superficie externa: {surfaceResult.status}
                                {surfaceResult.surface && ` · ${surfaceResult.surface.fuzzRuns} fuzz runs${surfaceResult.surface.proxy ? ' · proxy+impl' : ''}`}
                            </div>
                            <div className="normal-case tracking-normal text-zinc-300">{surfaceResult.verdict}</div>
                            {surfaceResult.surface?.targets?.map(t => (
                                <div key={t.target} className="mt-1 text-zinc-500 normal-case tracking-normal">
                                    {t.target} · {t.status} · {t.functionsScanned} funciones
                                </div>
                            ))}
                            {surfaceResult.fork && (
                                <div className="mt-1 text-zinc-500">
                                    {surfaceResult.fork.network} · bloque {surfaceResult.fork.blockNumber} · hash {surfaceResult.fork.deployedCodeFingerprint}
                                </div>
                            )}
                            {surfaceResult.logs && (
                                <pre className="mt-2 normal-case tracking-normal bg-black/40 p-2 rounded max-h-32 overflow-auto custom-scrollbar whitespace-pre-wrap text-zinc-400">
                                    {surfaceResult.logs}
                                </pre>
                            )}
                        </div>
                    )}

                    {blastResult && (
                        <div className={cn(
                            "col-span-12 p-4 rounded-lg border text-[10px] font-mono uppercase tracking-wider",
                            blastResult.status === 'BLAST_MEASURED' ? "border-red-500/30 bg-red-500/10 text-red-400" :
                                "border-white/10 bg-surface text-zinc-400"
                        )}>
                            <div className="font-black mb-1">Blast radius: {blastResult.status}</div>
                            {blastResult.blastRadius && (
                                <div className="normal-case tracking-normal text-zinc-300 space-y-1">
                                    <div>Roles: <span className="font-mono text-white">{(blastResult.blastRadius.privilegedRoles || [blastResult.blastRadius.privileged]).join(' · ')}</span></div>
                                    {blastResult.blastRadius.capital && (
                                        <div>Capital del atacante: {blastResult.blastRadius.capital.source === 'ON_CHAIN_BALANCE' ? `${blastResult.blastRadius.capital.eth?.toFixed(6)} ETH (saldo real en bloque)` : '100 ETH simulados'}</div>
                                    )}
                                    <div>Drenaje medido: <span className="font-bold text-red-400">{blastResult.blastRadius.deltaEth?.toFixed(6)} ETH</span> ≈ ${blastResult.blastRadius.deltaUsd?.toFixed(2)} USD</div>
                                    <div>Balance del contrato: {blastResult.blastRadius.targetEth?.toFixed(6)} ETH · bloque {blastResult.blastRadius.blockNumber} · {blastResult.blastRadius.candidates} funciones candidatas</div>
                                    {blastResult.blastRadius.tokenExposure?.length > 0 && (
                                        <div>ERC20 expuestos: {blastResult.blastRadius.tokenExposure.map(t => `${t.amount.toFixed(2)} ${t.symbol}`).join(', ')} ≈ ${blastResult.blastRadius.tokenExposureUsd?.toFixed(2)}</div>
                                    )}
                                    {blastResult.blastRadius.tokenDrain?.some(t => t.amount > 0) && (
                                        <div className="text-red-400">ERC20 drenados: {blastResult.blastRadius.tokenDrain.filter(t => t.amount > 0).map(t => `${t.amount.toFixed(2)} ${t.symbol}`).join(', ')} ≈ ${blastResult.blastRadius.tokenDrainUsd?.toFixed(2)}</div>
                                    )}
                                    {blastResult.blastRadius.roleInspection?.map(r => (
                                        <div key={r.address} className={r.risk === 'EOA_SINGLE_POINT' ? 'text-red-400' : 'text-primary'}>
                                            {r.address} · {r.risk}{r.threshold !== null ? ` (${r.threshold}/${r.owners.length})` : ''}
                                        </div>
                                    ))}
                                </div>
                            )}
                            <div className="normal-case tracking-normal text-zinc-400 mt-2">{blastResult.verdict}</div>
                            {blastResult.blastRadius?.reasons?.length > 0 && (
                                <ul className="mt-2 normal-case tracking-normal text-[10px] text-zinc-500 list-disc list-inside space-y-1">
                                    {blastResult.blastRadius.reasons.map((reason, i) => <li key={i}>{reason}</li>)}
                                </ul>
                            )}
                        </div>
                    )}

                    {broadcastOpen && (
                        <div className="col-span-12 p-4 rounded-lg border border-red-500/20 bg-red-500/5 space-y-3">
                            <div className="text-[10px] font-black uppercase tracking-widest text-red-400">
                                Envío real · solo {auditResult.network} · requiere firma en MetaMask
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                                {['to', 'data', 'valueWei', 'gasLimit', 'confirm'].map(key => (
                                    <input
                                        key={key}
                                        value={broadcastForm[key]}
                                        onChange={(e) => setBroadcastForm(prev => ({ ...prev, [key]: e.target.value }))}
                                        placeholder={key === 'confirm' ? 'BROADCAST_TESTNET' : key}
                                        className="bg-surface-lighter border border-white/10 rounded-lg px-3 py-2 text-[10px] font-mono text-white placeholder:text-zinc-700"
                                    />
                                ))}
                            </div>
                            <button
                                onClick={handleBroadcast}
                                disabled={sending}
                                className="px-4 py-2 bg-red-500 text-white font-black uppercase text-[10px] tracking-widest rounded-lg"
                            >
                                {sending ? 'Enviando...' : 'Firmar y enviar'}
                            </button>
                            {broadcastResult && (
                                <pre className="bg-black/50 p-3 rounded text-[10px] font-mono text-zinc-300 whitespace-pre-wrap">
                                    {JSON.stringify(broadcastResult, null, 2)}
                                </pre>
                            )}
                        </div>
                    )}

                    {/* Left Panel: Score and Findings */}
                    <div className="col-span-3 space-y-6">
                        <div className="glass-card p-6">
                            <RiskScoreBar
                                score={auditResult.riskScore || 0}
                                basis={auditResult.summary?.riskScoreBasis}
                                confirmed={auditResult.summary?.confirmedScore || 0}
                            />
                        </div>

                        <div className="flex-1 overflow-hidden h-[calc(100%-140px)]">
                            <VulnerabilityPanel
                                vulnerabilities={auditResult.findings || []}
                                onSelect={(v) => setSelectedVuln(v)}
                                selectedId={selectedVuln?.id}
                                contractCode={auditResult.code}
                                address={auditResult.address}
                                network={auditResult.network}
                                roleAddress={linkedWallet.trim() || null}
                                onEvidence={applyEvidence}
                            />
                        </div>
                    </div>

                    {/* Center/Right: Code Explorer */}
                    <div className="col-span-9 flex flex-col gap-6 h-full">
                        <div className="flex-1 min-h-0 bg-surface rounded-2xl border border-white/5 overflow-hidden">
                            <CodeViewer
                                code={auditResult.code}
                                vulnerabilities={auditResult.findings || []}
                                selectedVuln={selectedVuln}
                                onLineClick={(line) => {
                                    const v = auditResult.findings?.find(vl => line >= vl.lines[0] && line <= vl.lines[1]);
                                    if (v) setSelectedVuln(v);
                                }}
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AuditPage;
