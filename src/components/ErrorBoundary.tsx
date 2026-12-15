import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Changing this value clears a previous section error. */
  resetKey: string;
}

interface ErrorBoundaryState {
  failed: boolean;
}

/** Keeps one broken/lazily-loaded section from blanking the whole console. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Do not send potentially sensitive UI state to an external service.
    console.error('TTE section failed to render:', error.message, info.componentStack);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card text-center" role="alert">
        <AlertTriangle className="mx-auto mb-3 text-amber-400" size={32} aria-hidden="true" />
        <h3 className="font-extrabold mb-2">تعذر عرض هذا القسم</h3>
        <p className="text-sm text-slate-400 mb-4">
          قد يكون الاتصال انقطع أثناء تحميل القسم. لم يتم تنفيذ أي أمر تداول بسبب هذا الخطأ.
        </p>
        <button className="btn-primary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} aria-hidden="true" />
          إعادة تحميل اللوحة
        </button>
      </div>
    );
  }
}
