import React from 'react';

import { Button } from '@/design-system';
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(_error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);

    const errorMessage = String(error?.message || error || '');
    const isLikelyLazyChunkMismatch =
      errorMessage.includes('Minified React error #306') ||
      errorMessage.includes('Lazy element type must resolve') ||
      errorMessage.includes('Failed to fetch dynamically imported module');

    if (isLikelyLazyChunkMismatch) {
      const reloadGuardKey = 'lazy_chunk_autoreload_once';
      const alreadyRetried = sessionStorage.getItem(reloadGuardKey) === '1';

      if (!alreadyRetried) {
        sessionStorage.setItem(reloadGuardKey, '1');
        const target = `${window.location.pathname}?v=${Date.now()}${window.location.hash || ''}`;
        window.location.replace(target);
        return;
      }
    } else {
      // Réinitialiser le garde-fou si l'erreur n'est pas liée aux chunks/lazy imports.
      sessionStorage.removeItem('lazy_chunk_autoreload_once');
    }

    this.setState({
      error: error,
      errorInfo: errorInfo,
    });
  }

  render() {
    if (this.state.hasError) {
      const isDev = import.meta.env.DEV;
      const { moduleName } = this.props;
      const isInline = !!moduleName;

      const bg = 'var(--theme-danger-bg, #fef2f2)';
      const textColor = 'var(--theme-danger-text, #991b1b)';
      const mutedColor = 'var(--theme-text-gray, #6b7280)';
      const preBg = 'var(--theme-bg-secondary, #fdd)';
      const btnBg = 'var(--theme-danger, #dc2626)';

      return (
        <div
          className={[
            'u-dyn-padding',
            bg ? 'u-dyn-background' : '',
            textColor ? 'u-dyn-color' : '',
            (isInline ? '16px' : undefined) ? 'u-dyn-margin' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            '--u-padding': isInline ? '24px' : '40px',
            '--u-background': bg,
            '--u-color': textColor,
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            fontSize: '14px',
            overflow: 'auto',
            height: isInline ? 'auto' : '100vh',
            minHeight: isInline ? '200px' : undefined,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: isInline ? '12px' : undefined,
            '--u-margin': isInline ? '16px' : undefined,
          }}
        >
          <h1 style={{ fontSize: isInline ? '18px' : '24px', marginBottom: '12px' }}>
            {moduleName ? `Erreur dans le module ${moduleName}` : 'Une erreur est survenue'}
          </h1>
          <p
            className={mutedColor ? 'u-dyn-color' : undefined}
            style={{ '--u-color': mutedColor, marginBottom: '20px', textAlign: 'center' }}
          >
            L'application a rencontré un problème inattendu.
          </p>
          {isDev && (
            <>
              <pre
                className={['u-dyn-padding', preBg ? 'u-dyn-background' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  '--u-background': preBg,
                  '--u-padding': '10px',
                  overflow: 'auto',
                  maxWidth: '90%',
                  marginBottom: '10px',
                  borderRadius: '6px',
                  fontSize: '12px',
                }}
              >
                {this.state.error && this.state.error.toString()}
              </pre>
              <pre
                className={['u-dyn-padding', preBg ? 'u-dyn-background' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  '--u-background': preBg,
                  '--u-padding': '10px',
                  overflow: 'auto',
                  maxWidth: '90%',
                  fontSize: '12px',
                  borderRadius: '6px',
                }}
              >
                {this.state.errorInfo && this.state.errorInfo.componentStack}
              </pre>
            </>
          )}
          <Button
            className={['u-dyn-padding u-dyn-color u-dyn-border', btnBg ? 'u-dyn-background' : '']
              .filter(Boolean)
              .join(' ')}
            variant="ghost"
            onClick={() =>
              isInline
                ? this.setState({ hasError: false, error: null, errorInfo: null })
                : window.location.reload()
            }
            style={{
              marginTop: '20px',
              '--u-padding': '10px 24px',
              '--u-background': btnBg,
              '--u-color': 'var(--theme-text-on-accent, white)',
              '--u-border': 'none',
              borderRadius: '8px',
              fontSize: '16px',
              cursor: 'pointer',
            }}
          >
            Recharger la page
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
