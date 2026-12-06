import React from 'react';

// Evita que un error de render deje la app en pantalla blanca.
// Muestra el mensaje real y permite recargar sin perder el backend.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[radar] UI crash:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#08090a] text-white p-8">
          <div className="glass-card rounded-2xl border border-red-500/20 p-8 max-w-lg space-y-4">
            <h1 className="text-xl font-black uppercase italic text-red-400">La interfaz encontró un error</h1>
            <p className="text-sm text-zinc-400 font-mono break-words">
              {String(this.state.error?.message || this.state.error)}
            </p>
            <p className="text-xs text-zinc-600">
              El backend sigue corriendo. Si el error persiste, desactiva extensiones del navegador
              (traductores, Grammarly, modo oscuro) que modifiquen el DOM.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-primary text-black font-black uppercase text-xs tracking-widest"
            >
              Recargar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
