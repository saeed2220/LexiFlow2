import type {ReactNode} from 'react';
import {BrowserRouter} from 'react-router-dom';
import {ContainerProvider} from './ContainerProvider';
import {ErrorBoundary} from './ErrorBoundary';

export function AppProviders({children}: {readonly children: ReactNode}) {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <ContainerProvider>{children}</ContainerProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
