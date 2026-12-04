import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Erreur de rendu non rattrapée : React démonte toute l'interface et laissait une page
 * blanche, sans moyen d'en sortir depuis l'app Android. Message et bouton « Recharger » à la
 * place (textes en dur : le contexte de traduction peut être celui qui a échoué).
 */
export default class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[App] Erreur de rendu :', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const fr = (navigator.language || '').toLowerCase().startsWith('fr');
    return (
      <div style={{
        maxWidth: 340, margin: '20vh auto 0', padding: 20, textAlign: 'center',
        fontFamily: 'Segoe UI, Roboto, sans-serif', color: '#1a3b5c', background: '#fff',
        border: '1px solid #b8d6f3', borderRadius: 6, boxShadow: '0 2px 10px rgba(30,95,168,.15)'
      }}>
        <p>{fr ? 'Une erreur a interrompu OpenWLM.' : 'An error interrupted OpenWLM.'}</p>
        <button type="button" style={{ marginTop: 8, padding: '8px 24px', fontSize: 15, cursor: 'pointer' }}
          onClick={() => window.location.reload()}>
          {fr ? 'Recharger' : 'Reload'}
        </button>
      </div>
    );
  }
}
