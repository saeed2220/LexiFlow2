import {Component, type ErrorInfo, type ReactNode} from 'react';
import {ErrorPage} from '../../shared/pages/ErrorPage';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return {hasError: true};
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Reserved for structured client error reporting in later phases.
  }

  private readonly handleReset = (): void => {
    this.setState({hasError: false});
  };

  public override render(): ReactNode {
    if (this.state.hasError) {
      return <ErrorPage onReset={this.handleReset} />;
    }
    return this.props.children;
  }
}
