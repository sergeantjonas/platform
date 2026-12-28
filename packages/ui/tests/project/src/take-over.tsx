import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { Part } from './parts.tsx';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  hydrateRoot(
    root,
    <StrictMode>
      <Part name={location.pathname.slice(1)} />
    </StrictMode>,
  );
}
